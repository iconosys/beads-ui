import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { AuthRefused, loadAuth, parseReceiverMap, replaceCredential, sha256Hex } from "./auth.ts";
import type { ConfigEnv } from "./config.ts";

export const ADMIN_USAGE = `       beads-ui-web issue-receiver-token <host>

  issue-receiver-token  issue <host>'s receiver token, printed once; it replaces any earlier one`;

const HOST_NAME = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;

class CommandFailed extends Error {}

export async function issueReceiverToken(argv: readonly string[], env: ConfigEnv): Promise<number> {
  let positionals: string[];
  try {
    ({ positionals } = parseArgs({ args: [...argv], allowPositionals: true }));
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\nusage: ${ADMIN_USAGE.trimStart()}\n`);
    return 2;
  }
  try {
    const settings = await loadAuth(env);
    const host = positionals[0];
    if (host === undefined || !HOST_NAME.test(host)) {
      throw new CommandFailed("issue-receiver-token takes the receiving host's name");
    }
    const map = parseReceiverMap(await readFile(settings.receiverToken, "utf8"));
    if (map === undefined) {
      throw new CommandFailed(`[auth] receiver_token: ${settings.receiverToken} is malformed`);
    }
    const token = randomBytes(32).toString("base64url");
    map.tokens[host] = sha256Hex(token);
    await replaceCredential(settings.receiverToken, `${JSON.stringify(map, null, 2)}\n`);
    process.stdout.write(`${token}\n`);
    process.stderr.write(
      `beads-ui web: ${host}'s receiver token, shown once; it replaces any earlier one for ${host}\n`,
    );
    return 0;
  } catch (error) {
    if (error instanceof AuthRefused || error instanceof CommandFailed) {
      process.stderr.write(`beads-ui web: ${error.message}\n`);
      return 1;
    }
    throw error;
  }
}
