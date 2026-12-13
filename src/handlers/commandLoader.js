import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Create a hot-reloadable command registry backed by a directory of ESM command modules.
 * Files starting with "_" or "." (such as _template.js) are skipped automatically.
 * @param {string} commandsDir
 */
export function createCommandRegistry(commandsDir) {
  const resolvedDir = path.resolve(commandsDir);
  let byName = new Map();
  let uniqueList = [];
  let reloadSeq = 0;

  async function reload() {
    reloadSeq += 1;
    const nextByName = new Map();
    const nextUnique = [];

    const entries = await fs.readdir(resolvedDir, { withFileTypes: true });
    const files = entries
      .filter(
        (entry) =>
          entry.isFile() &&
          entry.name.endsWith('.js') &&
          !entry.name.startsWith('_') &&
          !entry.name.startsWith('.')
      )
      .map((entry) => entry.name)
      .sort();

    for (const fileName of files) {
      const fullPath = path.join(resolvedDir, fileName);
      const fileUrl = `${pathToFileURL(fullPath).href}?v=${reloadSeq}_${Date.now()}`;
      const mod = await import(fileUrl);
      const cmd = mod.default || mod.command;

      if (!cmd || typeof cmd.name !== 'string' || typeof cmd.execute !== 'function') {
        console.warn(`[commands] Skipping ${fileName}: missing default export { name, execute }.`);
        continue;
      }

      const normalized = {
        ...cmd,
        name: cmd.name.trim().toLowerCase(),
        aliases: Array.isArray(cmd.aliases)
          ? cmd.aliases.map((a) => String(a).trim().toLowerCase()).filter(Boolean)
          : [],
        category: String(cmd.category || 'general').trim().toLowerCase(),
        description: String(cmd.description || 'No description provided.'),
        usage: String(cmd.usage || cmd.name),
        ownerOnly: Boolean(cmd.ownerOnly),
        groupOnly: Boolean(cmd.groupOnly),
        dmOnly: Boolean(cmd.dmOnly),
        adminOnly: Boolean(cmd.adminOnly),
        cooldownMs: typeof cmd.cooldownMs === 'number' ? Math.max(0, cmd.cooldownMs) : null,
        fileName,
      };

      const keys = [normalized.name, ...normalized.aliases];
      for (const key of keys) {
        if (nextByName.has(key)) {
          console.warn(
            `[commands] Alias collision for "${key}" in ${fileName}; overwriting previous.`
          );
        }
        nextByName.set(key, normalized);
      }

      nextUnique.push(normalized);
    }

    byName = nextByName;
    uniqueList = nextUnique;
    return uniqueList.length;
  }

  function get(nameOrAlias) {
    if (!nameOrAlias) return null;
    return byName.get(String(nameOrAlias).trim().toLowerCase()) || null;
  }

  function list() {
    return [...uniqueList];
  }

  return {
    commandsDir: resolvedDir,
    reload,
    get,
    list,
  };
}
