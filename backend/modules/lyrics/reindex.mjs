// Rebuilds the lyrics archive's index.db from its JSON files (the JSON files are the source of truth).
//   npm run lyrics:reindex                  (in backend/; uses the folder chosen in Settings, default ~/textvault)
//   MUSEHIK_TEXTVAULT=D:\textvault npm run lyrics:reindex
import { closeIndex, rebuildIndex, vaultInfo } from './vault.mjs';

const result = await rebuildIndex();
const info = vaultInfo();
console.log(`Lyrics archive: ${info.dir}`);
console.log(`Indexed ${result.songs} song(s): ${info.found} with lyrics (${info.synced} synced), ${info.instrumental} instrumental.`);
for (const { file, error } of result.errors) console.warn(`  skipped ${file}: ${error}`);
closeIndex();
process.exitCode = result.errors.length ? 1 : 0;
