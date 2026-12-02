-- Minimal fixture for CI's empty test database, so the DB-backed web tests
-- (test:identity, test:multidto) have something to read. Never run against
-- the live archive.
INSERT INTO "Guild" ("id", "name", "updatedAt") VALUES
  ('900000000000000001', 'CI Guild', now());

INSERT INTO "Channel" ("id", "guildId", "name", "updatedAt") VALUES
  ('900000000000000010', '900000000000000001', 'ci-channel', now());

INSERT INTO "Section" ("id", "name", "originChannelId", "order", "updatedAt") VALUES
  ('cciseedsection0000000001', 'CI Section One', '900000000000000010', 0, now()),
  ('cciseedsection0000000002', 'CI Section Two', '900000000000000010', 1, now());

INSERT INTO "Message" ("id", "channelId", "sectionId", "authorId", "authorUsername", "authorDisplayName", "content", "createdAt", "raw") VALUES
  ('900000000000000101', '900000000000000010', 'cciseedsection0000000001', '900000000000001001', 'dicebot', 'Dice Bot', 'Rolling for initiative.', '2024-01-01T00:00:01Z', '{}'),
  ('900000000000000102', '900000000000000010', 'cciseedsection0000000001', '900000000000001002', 'narrator', 'Narrator', 'The story begins.', '2024-01-01T00:00:02Z', '{}'),
  ('900000000000000201', '900000000000000010', 'cciseedsection0000000002', '900000000000001002', 'narrator', 'Narrator', 'A second chapter.', '2024-01-02T00:00:01Z', '{}'),
  ('900000000000000202', '900000000000000010', 'cciseedsection0000000002', '900000000000001001', 'dicebot', 'Dice Bot', 'Another roll.', '2024-01-02T00:00:02Z', '{}'),
  ('900000000000000301', '900000000000000010', NULL, '900000000000001002', 'narrator', 'Narrator', 'An unsectioned message.', '2024-01-03T00:00:01Z', '{}');

INSERT INTO "CharacterPreset" ("id", "name", "createdById", "updatedById", "updatedAt") VALUES
  ('cciseedpreset00000000001', 'Example Character', '900000000000001002', '900000000000001002', now());
