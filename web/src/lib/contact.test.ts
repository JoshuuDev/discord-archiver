import assert from "node:assert/strict";
import {
  buildResendPayload,
  contactSchema,
  createRateLimiter,
  isSpam,
  type ContactConfig,
} from "./contact";

const config: ContactConfig = {
  apiKey: "re_test_key",
  to: "operator@example.com",
  from: "operator@example.com",
};

function validInput(overrides: Record<string, unknown> = {}) {
  return {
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

// --- buildResendPayload: shape + content ---
{
  const payload = buildResendPayload(validInput(), config);
  assert.equal(payload.from, "operator@example.com");
  assert.equal(payload.to, "operator@example.com");
  assert.equal(payload.reply_to, "ada@example.com");
  assert.ok(payload.subject.includes("Ada Lovelace"));
  assert.ok(payload.text.includes("found a typo"));
  assert.ok(payload.text.includes("ada@example.com"));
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
