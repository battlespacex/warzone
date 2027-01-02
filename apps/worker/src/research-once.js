import { supabase } from "./supabase.js";
import { collectResearch } from "./collect-research.js";

try {
    const results = await collectResearch({ db: supabase });
    console.log(JSON.stringify(results));
    if (results.some(result => ["failed", "storage_error"].includes(result.outcome))) process.exitCode = 1;
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
