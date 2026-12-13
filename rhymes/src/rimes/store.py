"""rimes.db: everything computed, pointing back to the original texts by character positions."""

import sqlite3
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS text (
  id TEXT PRIMARY KEY, json_path TEXT, lyrics_sha256 TEXT, language TEXT, artist TEXT, title TEXT, year INTEGER,
  source_kind TEXT NOT NULL DEFAULT 'rap');
CREATE TABLE IF NOT EXISTS section (
  text_id TEXT, idx INTEGER, kind TEXT, start_char INTEGER, end_char INTEGER, repeat_of INTEGER,
  PRIMARY KEY (text_id, idx));
CREATE TABLE IF NOT EXISTS vers (
  text_id TEXT, idx INTEGER, section_idx INTEGER, start_char INTEGER, end_char INTEGER, kind TEXT,
  merged_from_lines INTEGER, needs_review INTEGER, copy_key TEXT, ipa TEXT, PRIMARY KEY (text_id, idx));
CREATE TABLE IF NOT EXISTS token (
  text_id TEXT, vers_idx INTEGER, idx INTEGER, start_char INTEGER, end_char INTEGER, surface TEXT, norm TEXT,
  is_back INTEGER, ipa TEXT, source TEXT, confidence REAL, PRIMARY KEY (text_id, vers_idx, idx));
CREATE TABLE IF NOT EXISTS syllable (
  text_id TEXT, idx INTEGER, vers_idx INTEGER, token_idx INTEGER, start_char INTEGER, end_char INTEGER,
  onset TEXT, nucleus TEXT, coda TEXT, word_final INTEGER, vers_final INTEGER, is_back INTEGER, confidence REAL,
  PRIMARY KEY (text_id, idx));
CREATE TABLE IF NOT EXISTS pron_cache (
  norm TEXT, lang TEXT, ipa TEXT, source TEXT, PRIMARY KEY (norm, lang));
CREATE TABLE IF NOT EXISTS run (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, code_version TEXT,
  config_hash TEXT, config_json TEXT, notes TEXT);
CREATE TABLE IF NOT EXISTS analysis (
  text_id TEXT, lyrics_sha256 TEXT, config_hash TEXT, code_version TEXT, run_id INTEGER, payload TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (text_id, lyrics_sha256, config_hash, code_version));
CREATE TABLE IF NOT EXISTS rhyme (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER, text_id TEXT,
  a_syl_start INTEGER, a_syl_end INTEGER, b_syl_start INTEGER, b_syl_end INTEGER,
  a_start_char INTEGER, a_end_char INTEGER, b_start_char INTEGER, b_end_char INTEGER,
  type TEXT, position TEXT, n_syll INTEGER, strength REAL, richness TEXT, family_key TEXT, distance INTEGER,
  ipa_a TEXT, ipa_b TEXT, features_json TEXT);
CREATE INDEX IF NOT EXISTS rhyme_text ON rhyme(text_id, run_id);
CREATE TABLE IF NOT EXISTS metric (
  run_id INTEGER, text_id TEXT, scope TEXT, scope_idx INTEGER, name TEXT, value REAL);
-- The rhyme index: one row per lyric line, its ending as heard, and the longest end rhyme the detector found on it.
-- Search by sound reads this table (rimes son "hameur"); it is refilled each time a text is analysed.
CREATE TABLE IF NOT EXISTS fin (
  text_id TEXT, vers_idx INTEGER, section_idx INTEGER, couplet_pos INTEGER, start_char INTEGER, end_char INTEGER,
  ligne TEXT, copy_key TEXT,
  syllabes TEXT,  -- JSON, the last syllables, oldest first: [onset, nucleus, coda, confidence, word, start, end]
                  -- (start/end: characters from the start of the line)
  cle TEXT,       -- sound class of the last vowel (the search looks there first)
  ipa TEXT,       -- the ending as read, syllables separated by spaces
  rime_n INTEGER, rime_type TEXT, richesse TEXT, rime_force REAL,  -- best end rhyme at the default view (or NULL)
  PRIMARY KEY (text_id, vers_idx));
CREATE INDEX IF NOT EXISTS fin_cle ON fin(cle);
-- Which texts the index covers, and with which settings and detector code (rimes indexer skips those up to date).
CREATE TABLE IF NOT EXISTS indexe (
  text_id TEXT PRIMARY KEY, lyrics_sha256 TEXT, config_hash TEXT, code_version TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS judgment (
  id INTEGER PRIMARY KEY AUTOINCREMENT, text_id TEXT,
  a_start_char INTEGER, a_end_char INTEGER, b_start_char INTEGER, b_end_char INTEGER,
  verdict TEXT CHECK (verdict IN ('rime', 'rime_pas', 'partiel', 'manquee')), note TEXT,
  author TEXT, round INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
"""


def connect(path: Path) -> sqlite3.Connection:
    db = sqlite3.connect(path)
    db.executescript(SCHEMA)
    return db
