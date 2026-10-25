import { Client, handle_file } from "@gradio/client";
import fs from "fs";

const HF_TOKEN = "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";
const SPACE_ID = "vianshah/diagnoscope-ai";

async function createDummyImage() {
    const base64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const buffer = Buffer.from(base64, "base64");
    fs.writeFileSync("dummy_test.png", buffer);
    return "dummy_test.png";
}

async function runTests() {
    const dummyImage = await createDummyImage();

    try {
        const client = await Client.connect(SPACE_ID, { hf_token: HF_TOKEN });
        console.log(`\n==========================================`);
        console.log(`Testing: /predict_tumor`);
        try {
            const result = await client.predict("/predict_tumor", {
                image_path: handle_file(dummyImage)
            });
            console.log(`result.data length: ${result.data.length}`);
            console.log("JSON KEYS:", Object.keys(result.data[0]));
            if (result.data[0].heatmap_base64) {
                console.log("Has heatmap_base64!", result.data[0].heatmap_base64.slice(0, 50));
            }
            if (result.data[1]) {
                console.log("Gallery:", JSON.stringify(result.data[1]).slice(0, 200));
            }
        } catch (e) { console.log(`❌ FAIL: ${e.message}`); }

    } catch (err) {
        console.error(err.message);
    } finally {
        fs.unlinkSync(dummyImage);
    }
}

runTests();
