/** The starkeep-core checkout that the local try runs. `STARKEEP_CORE_DIR` names another one. */
import { pathToFileURL } from "node:url";

const folder = process.env["STARKEEP_CORE_DIR"];
const core = folder ? pathToFileURL(`${folder}/`) : new URL("../../../starkeep-core/", import.meta.url);

/** Imports a file of the checkout. This project does not type it. */
export const fromCore = (path: string): Promise<any> => import(inCore(path).href);
export const inCore = (path: string): URL => new URL(path, core);
