import assert from "node:assert/strict";
import {
  buildResendPayload,
  contactSchema,
  createRateLimiter,
  formatIdentity,
  isLegalType,
  isSpam,
  requiresLogin,
  subjectFor,
  type ContactConfig,
  type ContactInput,
} from "./contact";

const config: ContactConfig = {
  apiKey: "re_test_key",
  to: "operator@example.com",
  from: "operator@example.com",
};

function validInput(overrides: Partial<ContactInput> = {}): ContactInput {
  return {
    type: "general",
    name: "Ada Lovelace",
    email: "ada@example.com",
    message:
      "Hello! I found a typo in the archive and wanted to report it to you.",
    website: "",
    ...overrides,
  };
}

// --- schema: valid input passes ---
assert.equal(contactSchema.safeParse(validInput()).success, true);

// --- schema: type handling ---
assert.equal(
  contactSchema.safeParse(validInput({ type: "dmca_takedown" })).success,
  true
);
assert.equal(
  contactSchema.safeParse({
    type: "not-a-type",
    name: "Ada",
    email: "ada@example.com",
    message: "Hello, this is a valid-length message.",
    website: "",
  }).success,
  false
);
{
  const { name, email, message } = validInput();
  const parsed = contactSchema.safeParse({ name, email, message });
  assert.equal(parsed.success, true);
  if (parsed.success) assert.equal(parsed.data.type, "general", "defaults");
}

// --- schema: required fields ---
assert.equal(contactSchema.safeParse(validInput({ name: "  " })).success, false);
assert.equal(
  contactSchema.safeParse(validInput({ email: "not-an-email" })).success,
  false
);
assert.equal(
  contactSchema.safeParse(validInput({ message: "too short" })).success,
  false
);

// --- schema: length caps ---
assert.equal(
  contactSchema.safeParse(validInput({ name: "x".repeat(101) })).success,
  false
);
assert.equal(
  contactSchema.safeParse(validInput({ email: `${"a".repeat(250)}@x.co` }))
    .success,
  false
);
assert.equal(
  contactSchema.safeParse(validInput({ message: "x".repeat(5001) })).success,
  false
);

// --- schema: missing honeypot field is fine (defaults to "") ---
{
  const { name, email, message } = validInput();
  const parsed = contactSchema.safeParse({ name, email, message });
  assert.equal(parsed.success, true);
  if (parsed.success) assert.equal(parsed.data.website, "");
}

// --- isSpam: honeypot filled = spam, otherwise not ---
assert.equal(isSpam(validInput()), false);
assert.equal(isSpam(validInput({ website: "http://spam.example" })), true);
assert.equal(
  contactSchema.safeParse(validInput({ website: "http://spam.example" }))
    .success,
  true, // schema accepts; the route drops it silently
  "honeypot content must still parse so bots get a normal response"
);

// --- requiresLogin: only the data-privacy types ---
assert.equal(requiresLogin("general"), false);
assert.equal(requiresLogin("suggestion"), false);
assert.equal(requiresLogin("dmca_takedown"), false);
assert.equal(requiresLogin("legal"), false);
assert.equal(requiresLogin("personal_data_request"), true);
assert.equal(requiresLogin("delete_my_data"), true);

// --- isLegalType: legal categories flagged urgent ---
assert.equal(isLegalType("general"), false);
assert.equal(isLegalType("suggestion"), false);
assert.equal(isLegalType("personal_data_request"), false);
assert.equal(isLegalType("delete_my_data"), true);
assert.equal(isLegalType("dmca_takedown"), true);
assert.equal(isLegalType("legal"), true);

// --- subjectFor ---
assert.equal(
  subjectFor("general", "Ada"),
  "Contact form message from Ada"
);
assert.equal(subjectFor("suggestion", "Ada"), "[Suggestion] Ada");
assert.equal(
  subjectFor("delete_my_data", "Ada"),
  "[URGENT LEGAL REQUEST] Delete My Data — Ada"
);
assert.equal(
  subjectFor("dmca_takedown", "Ada"),
  "[URGENT LEGAL REQUEST] DMCA Takedown — Ada"
);
assert.equal(
  subjectFor("legal", "Ada"),
  "[URGENT LEGAL REQUEST] Legal Request — Ada"
);

// --- formatIdentity ---
assert.equal(formatIdentity(null), "");
assert.ok(
  formatIdentity({ discordId: "123", name: "Ada" }).includes("Discord ID: 123")
);

// --- buildResendPayload: shape + content ---
{
  const payload = buildResendPayload(validInput(), config);
  assert.equal(payload.from, "operator@example.com");
  assert.equal(payload.to, "operator@example.com");
  assert.equal(payload.reply_to, "ada@example.com");
  assert.equal(payload.subject, "Contact form message from Ada Lovelace");
  assert.ok(payload.text.includes("Message type: General Message"));
  assert.ok(payload.text.includes("found a typo"));
  assert.ok(payload.text.includes("ada@example.com"));
}

// --- buildResendPayload: legal type header + identity block ---
{
  const payload = buildResendPayload(
    validInput({ type: "dmca_takedown", name: "Bob" }),
    config,
    { discordId: "424242", username: "bob", name: "Bob", role: "TRUSTED" }
  );
  assert.ok(payload.text.includes("[URGENT LEGAL REQUEST] Message type: DMCA Takedown"));
  assert.ok(payload.subject.startsWith("[URGENT LEGAL REQUEST]"));
  assert.ok(payload.text.includes("Discord ID: 424242"));
  assert.ok(payload.text.includes("Role: TRUSTED"));
}

// --- rate limiter: window semantics ---
{
  const limiter = createRateLimiter(2, 50);
  assert.equal(limiter.allow("1.2.3.4"), true);
  assert.equal(limiter.allow("1.2.3.4"), true);
  assert.equal(limiter.allow("1.2.3.4"), false, "third hit within window");
  assert.equal(limiter.allow("9.9.9.9"), true, "different key unaffected");

  const fresh = createRateLimiter(1, 10);
  assert.equal(fresh.allow("x"), true);
  assert.equal(fresh.allow("x"), false);
  // wait for the window to slide, then allowed again
  setTimeout(() => {
    assert.equal(fresh.allow("x"), true, "window slid, hit allowed again");
    console.log("contact tests passed");
  }, 30);
}
