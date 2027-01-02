/** The starkeep-core checkout that the local try runs. Its path stands in `tsconfig.json` too, until a release holds what Todo needs. */
import { pathToFileURL } from "node:url";

const folder = process.env["STARKEEP_CORE_DIR"];
const core = folder ? pathToFileURL(`${folder}/`) : new URL("../../../starkeep-core-todo-final/", import.meta.url);

/** Imports a file of the checkout. This project does not type it. */
export const fromCore = (path: string): Promise<any> => import(inCore(path).href);
export const inCore = (path: string): URL => new URL(path, core);
