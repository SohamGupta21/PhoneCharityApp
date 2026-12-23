import { backend } from "../_shared/http.mjs";
import { minuteHandler } from "../_shared/ingest.mjs";

const env = (name: string) => Deno.env.get(name);
Deno.serve(minuteHandler(env, backend(env)));
