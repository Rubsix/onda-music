import { sql } from "drizzle-orm";
import {
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

/* ------------------------------ Auth.js tables ------------------------------ */

export const users = pgTable("users", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name"),
  email: text("email").unique(),
  emailVerified: timestamp("emailVerified", { mode: "date" }),
  image: text("image"),
  password: text("password"),
});

export const accounts = pgTable(
  "accounts",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("providerAccountId").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (account) => ({
    compoundKey: primaryKey({
      columns: [account.provider, account.providerAccountId],
    }),
  }),
);

export const sessions = pgTable("sessions", {
  sessionToken: text("sessionToken").primaryKey(),
  userId: text("userId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expires: timestamp("expires", { mode: "date" }).notNull(),
});

export const verificationTokens = pgTable(
  "verificationTokens",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { mode: "date" }).notNull(),
  },
  (vt) => ({
    compoundKey: primaryKey({ columns: [vt.identifier, vt.token] }),
  }),
);

/* ------------------------------- Biblioteca --------------------------------- */

export const playlists = pgTable("playlists", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("userId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
});

export const playlistTracks = pgTable(
  "playlist_tracks",
  {
    id: integer("id").generatedAlwaysAsIdentity().primaryKey(),
    playlistId: text("playlistId")
      .notNull()
      .references(() => playlists.id, { onDelete: "cascade" }),
    videoId: text("videoId").notNull(),
    title: text("title").notNull(),
    artists: text("artists").notNull().default(""),
    album: text("album"),
    albumId: text("albumId"),
    thumbnail: text("thumbnail"),
    durationSec: integer("durationSec").notNull().default(0),
    position: integer("position").notNull(),
    addedAt: timestamp("addedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("playlist_tracks_pid_idx").on(t.playlistId, t.position)],
);

export const likes = pgTable(
  "likes",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    videoId: text("videoId").notNull(),
    title: text("title").notNull(),
    artists: text("artists").notNull().default(""),
    album: text("album"),
    albumId: text("albumId"),
    thumbnail: text("thumbnail"),
    durationSec: integer("durationSec").notNull().default(0),
    addedAt: timestamp("addedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.videoId] })],
);

export const history = pgTable(
  "history",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    videoId: text("videoId").notNull(),
    title: text("title").notNull(),
    artists: text("artists").notNull().default(""),
    album: text("album"),
    albumId: text("albumId"),
    thumbnail: text("thumbnail"),
    durationSec: integer("durationSec").notNull().default(0),
    playCount: integer("playCount").notNull().default(1),
    playedAt: timestamp("playedAt", { mode: "date" })
      .notNull()
      .default(sql`now()`),
  },
  (t) => [primaryKey({ columns: [t.userId, t.videoId] })],
);
