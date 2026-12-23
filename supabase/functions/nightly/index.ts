import { backend } from "../_shared/http.mjs";
import { nightlyHandler } from "../_shared/billing.mjs";

const env = (name: string) => Deno.env.get(name);
Deno.serve(nightlyHandler(env, backend(env)));
