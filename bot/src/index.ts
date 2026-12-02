import {
  Client,
  GatewayIntentBits,
  Partials,
  Events,
  REST,
  Routes,
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  PermissionFlagsBits,
  ChannelType,
  Channel,
  EmbedBuilder,
  Colors,
  MessageFlags,
  TextChannel,
  NewsChannel,
  ButtonInteraction,
} from "discord.js";
import { config, canRunExtract, isAdmin } from "./config.js";
import { extractChannel } from "./extract.js";
import { prisma } from "./db.js";
import { acquireChannelLock, failInterruptedJobs } from "./jobs.js";


type ExtractableChannel = TextChannel | NewsChannel;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
  ],
  partials: [Partials.Channel, Partials.Message],
});

// ---------- Slash command definitions ----------
// /extract. Registered to ALLOWED_GUILD_IDS.
const extractCommand = new SlashCommandBuilder()
  .setName("extract")
  .setDescription("Extract messages from a channel into the archive database")
  .setDMPermission(false)
  .addChannelOption((opt) =>
    opt
      .setName("channel")
      .setDescription("Channel in this server (defaults to current)")
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setRequired(false)
  )
  .addStringOption((opt) =>
    opt
      .setName("channel_id")
      .setDescription("Channel ID from any server the bot is in (overrides channel option)")
      .setRequired(false)
  )
  .addStringOption((opt) =>
    opt
      .setName("after")
      .setDescription("Only messages after this message ID (incremental)")
      .setRequired(false)
  )
  .addBooleanOption((opt) =>
    opt
      .setName("force")
      .setDescription("Re-fetch and update messages already in the database (keeps section assignments)")
      .setRequired(false)
  );


const commands = [extractCommand].map((c) => c.toJSON());


// ---------- Helpers ----------
async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(config.DISCORD_BOT_TOKEN);
  const clientId = config.DISCORD_CLIENT_ID || client.user?.id;
  if (!clientId) {
    console.warn("[bot] No client ID – skipping command registration");
    return;
  }

  try {
    const guildIds = config.ALLOWED_GUILD_IDS;

    if (guildIds.length > 0) {
      console.log(`[bot] Registering slash commands (extract) to ${guildIds.length} guild(s)…`);
      for (const guildId of guildIds) {
        await rest.put(Routes.applicationGuildCommands(clientId, guildId), {
          body: commands,
        });
        console.log(`[bot] Commands registered for guild ${guildId}`);
      }
    } else {
      console.log("[bot] No ALLOWED_GUILD_IDS set – registering global slash commands (may take up to 1h)…");
      await rest.put(Routes.applicationCommands(clientId), { body: commands });
      console.log("[bot] Global slash commands registered");
    }
  } catch (err) {
    console.error("[bot] Failed to register commands:", err);
  }
}

function memberRoleIds(interaction: ChatInputCommandInteraction): string[] {
  const member = interaction.member;
  if (!member || !("roles" in member)) return [];
  return Array.isArray(member.roles) ? member.roles : [...member.roles.cache.keys()];
}

/**
 * Bot-side gate only. Discord does not require Server Administrator to see the command.
 * Allowed: guild Administrator OR ADMIN_USER_IDS OR ADMIN_ROLE_IDS.
 */
function checkAccess(interaction: ChatInputCommandInteraction): boolean {
  const isGuildAdministrator =
    interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ?? false;

  if (
    !canRunExtract({
      userId: interaction.user.id,
      memberRoleIds: memberRoleIds(interaction),
      isGuildAdministrator,
    })
  ) {
    return false;
  }

  if (
    config.ALLOWED_GUILD_IDS.length > 0 &&
    interaction.guildId &&
    !config.ALLOWED_GUILD_IDS.includes(interaction.guildId)
  ) {
    return false;
  }

  return true;
}

/**
 * A guild Administrator only has authority over their own server. A channel in a
 * different server may be extracted only when that server is in ALLOWED_GUILD_IDS,
 * or by a bot admin (ADMIN_USER_IDS / ADMIN_ROLE_IDS).
 */
function canExtractFromGuild(interaction: ChatInputCommandInteraction, targetGuildId: string): boolean {
  if (interaction.guildId && targetGuildId === interaction.guildId) return true;
  if (config.ALLOWED_GUILD_IDS.includes(targetGuildId)) return true;
  return isAdmin(interaction.user.id, memberRoleIds(interaction));
}

// ---------- Command handlers ----------
const SNOWFLAKE_RE = /^\d{17,20}$/;

function isExtractableChannel(ch: Channel | null | undefined): ch is ExtractableChannel {
  return (
    !!ch &&
    "type" in ch &&
    (ch.type === ChannelType.GuildText || ch.type === ChannelType.GuildAnnouncement) &&
    "messages" in ch &&
    "guild" in ch
  );
}

async function resolveExtractChannel(
  interaction: ChatInputCommandInteraction
): Promise<{ ok: true; channel: ExtractableChannel } | { ok: false; error: string }> {
  const channelIdOpt = interaction.options.getString("channel_id")?.trim();
  const channelOption = interaction.options.getChannel("channel");

  if (channelIdOpt) {
    if (!SNOWFLAKE_RE.test(channelIdOpt)) {
      return { ok: false, error: "Invalid `channel_id`. Paste a Discord channel snowflake (17–20 digits)." };
    }
    let fetched;
    try {
      fetched = await client.channels.fetch(channelIdOpt);
    } catch {
      return { ok: false, error: "Could not access that channel. Check the ID and that the bot is in that server with View Channel + Read Message History." };
    }
    if (!fetched) return { ok: false, error: "Channel not found. Is the bot still in that server?" };
    if (!isExtractableChannel(fetched)) return { ok: false, error: "That ID is not a text or announcement channel." };
    return { ok: true, channel: fetched };
  }

  let candidate: Channel | null | undefined =
    channelOption && "messages" in channelOption ? channelOption : interaction.channel;
  if (!isExtractableChannel(candidate) && channelOption?.id) {
    try { candidate = await client.channels.fetch(channelOption.id); } catch { /* fallthrough */ }
  }
  if (!isExtractableChannel(candidate)) {
    return { ok: false, error: "Please choose a text or announcement channel, or pass `channel_id` for a channel in another server." };
  }
  return { ok: true, channel: candidate };
}

async function handleExtract(interaction: ChatInputCommandInteraction) {
  if (!checkAccess(interaction)) {
    await interaction.reply({ content: "You do not have permission to run this command.", flags: MessageFlags.Ephemeral });
    return;
  }
  const after = interaction.options.getString("after") ?? undefined;
  const force = interaction.options.getBoolean("force") ?? false;
  const resolved = await resolveExtractChannel(interaction);
  if (!resolved.ok) {
    await interaction.reply({ content: resolved.error, flags: MessageFlags.Ephemeral });
    return;
  }
  const targetChannel = resolved.channel;
  if (!canExtractFromGuild(interaction, targetChannel.guild.id)) {
    await interaction.reply({
      content: "You do not have permission to extract channels from that server.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const lock = await acquireChannelLock(prisma, targetChannel.id);
  if (!lock.ok) {
    await interaction.reply({
      content: `An extraction is already running for #${targetChannel.name}. Wait for it to finish, then try again.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  try {
    await runExtract(interaction, targetChannel, after, force);
  } finally {
    lock.release();
  }
}

async function runExtract(
  interaction: ChatInputCommandInteraction,
  targetChannel: ExtractableChannel,
  after: string | undefined,
  force: boolean
) {
  await interaction.deferReply();
  const guildLabel = targetChannel.guild ? ` (${targetChannel.guild.name})` : "";
  const progressEmbed = new EmbedBuilder()
    .setTitle("Starting extraction…")
    .setColor(Colors.Blurple)
    .setDescription(`Channel: **#${targetChannel.name}**${guildLabel}\nMode: **${force ? "force update" : "insert only"}**`)
    .setTimestamp();
  const progressMsg = await interaction.editReply({ embeds: [progressEmbed] });
  try {
    const result = await extractChannel({
      channel: targetChannel,
      afterMessageId: after,
      force,
      progressMessage: progressMsg,
    });
    console.log(`[bot] Extract finished for #${targetChannel.name}: created=${result.created} updated=${result.updated} (force=${force})`);
  } catch (err) {
    console.error("[bot] Extract command failed:", err);
  }
}

// ---------- Events (consolidated) ----------
client.once(Events.ClientReady, async (c) => {
  console.log(`[bot] Logged in as ${c.user.tag}`);

  // Register all commands (extract) to allowed guilds
  await registerCommands();

});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isChatInputCommand()) {
    try {
      const name = interaction.commandName;

      // Extract
      if (name === "extract") {
        await handleExtract(interaction);
        return;
      }
    } catch (err) {
      console.error("[bot] Interaction error:", err);
      const msg = "Something went wrong while running the command.";
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral });
      } else {
        await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral });
      }
    }
  }
});

// ---------- Start ----------
// Any job still `running` from before this boot was cut off by a crash or
// deploy; close it out so the admin Jobs page and the channel lock see it ended.
const bootedAt = new Date();
failInterruptedJobs(prisma, bootedAt)
  .then((count) => {
    if (count > 0) console.log(`[bot] Marked ${count} interrupted extraction job(s) as failed`);
  })
  .catch((err) => console.error("[bot] Failed to clean up interrupted extraction jobs:", err));

client.login(config.DISCORD_BOT_TOKEN).catch((err) => {
  console.error("[bot] Login failed:", err);
  process.exit(1);
});

// Graceful shutdown
process.on("SIGINT", async () => {
  console.log("[bot] Shutting down…");
  await prisma.$disconnect();
  client.destroy();
  process.exit(0);
});
