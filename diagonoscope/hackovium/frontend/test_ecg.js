import { Client, handle_file } from "@gradio/client";
import fs from "fs";

const HF_TOKEN = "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";
const SPACE_ID = "vianshah/diagnoscope-ai";

async function runTests() {
    console.log("Starting API Tests...\n");
    const dummyEcg = "0.1,0.2,0.3\n0.2,0.3,0.4\n";
    fs.writeFileSync("dummy_ecg.csv", dummyEcg);
    
    try {
        const client = await Client.connect(SPACE_ID, { hf_token: HF_TOKEN });

        console.log(`\n==========================================`);
        console.log(`Testing: /predict_ecg`);
        try {
            const result = await client.predict("/predict_ecg", { file_path: handle_file("dummy_ecg.csv") });
            console.log(`✅ PASS`);
            console.log(JSON.stringify(result.data[0], null, 2).slice(0, 500) + "...");
        } catch (e) {
            console.log(`❌ FAIL`);
            console.log(`Error: ${e.message}`);
        }
    } catch (err) {
        console.error("Failed to connect to Gradio Client:", err.message);
    } finally {
        fs.unlinkSync("dummy_ecg.csv");
    }
}

runTests();
