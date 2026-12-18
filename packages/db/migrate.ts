import { settings } from "../config/index.ts";
import { database } from "./index.ts";
const store = database(settings().db);
await store.migrate();
await store.db.end();
