import {
  Client,
  GatewayIntentBits,
  Partials,
  Collection,
  Events,
  REST,
  Routes,
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  PermissionFlagsBits,
  ChannelType,
  EmbedBuilder,
  Colors,
  MessageFlags,
} from "discord.js";
import { config, isAdmin } from "./config.js";
import { extractChannel } from "./extract.js";
import { prisma } from "./db.js";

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
const commands = [
  new SlashCommandBuilder()
    .setName("extract")
    .setDescription("Extract messages from a channel into the archive database")
    .addChannelOption((opt) =>
      opt
        .setName("channel")
        .setDescription("Channel to extract (defaults to current)")
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(false)
    )
    .addStringOption((opt) =>
      opt
        .setName("after")
        .setDescription("Only messages after this message ID (incremental)")
        .setRequired(false)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
].map((c) => c.toJSON());

// ---------- Helpers ----------
async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(config.DISCORD_BOT_TOKEN);
  const clientId = config.DISCORD_CLIENT_ID || client.user?.id;
  if (!clientId) {
    console.warn("[bot] No client ID – skipping command registration");
    return;
  }

  try {
    console.log("[bot] Registering slash commands…");
    await rest.put(Routes.applicationCommands(clientId), { body: commands });
    console.log("[bot] Slash commands registered");
  } catch (err) {
    console.error("[bot] Failed to register commands:", err);
  }
}

function checkAccess(interaction: ChatInputCommandInteraction): boolean {
  const member = interaction.member;
  const roleIds =
    member && "roles" in member
      ? Array.isArray(member.roles)
        ? member.roles
        : [...member.roles.cache.keys()]
      : [];

  if (!isAdmin(interaction.user.id, roleIds)) {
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

// ---------- Command handlers ----------
async function handleExtract(interaction: ChatInputCommandInteraction) {
  if (!checkAccess(interaction)) {
    await interaction.reply({
      content: "You do not have permission to run this command.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const channelOption = interaction.options.getChannel("channel");
  const after = interaction.options.getString("after") ?? undefined;

  const targetChannel =
    channelOption && "messages" in channelOption
      ? channelOption
      : interaction.channel;

  if (
    !targetChannel ||
    (targetChannel.type !== ChannelType.GuildText &&
      targetChannel.type !== ChannelType.GuildAnnouncement)
  ) {
    await interaction.reply({
      content: "Please choose a text or announcement channel.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // Defer + create progress message
  await interaction.deferReply();

  const progressEmbed = new EmbedBuilder()
    .setTitle("Starting extraction…")
    .setColor(Colors.Blurple)
    .setDescription(`Channel: **#${targetChannel.name}**`)
    .setTimestamp();

  const progressMsg = await interaction.editReply({ embeds: [progressEmbed] });

  try {
    const result = await extractChannel({
      channel: targetChannel as any,
      afterMessageId: after,
      progressMessage: progressMsg as any,
    });

    // Final edit is already done inside extractChannel, but just in case:
    console.log(
      `[bot] Extract finished for #${targetChannel.name}: ${result.processed} messages`
    );
  } catch (err) {
    console.error("[bot] Extract command failed:", err);
    // Error embed already set by extractChannel
  }
}

// ---------- Events ----------
client.once(Events.ClientReady, async (c) => {
  console.log(`[bot] Logged in as ${c.user.tag}`);
  await registerCommands();
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  try {
    if (interaction.commandName === "extract") {
      await handleExtract(interaction);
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
});

// ---------- Start ----------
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
