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
    console.log("Starting API Tests Detailed...\n");
    const dummyImage = await createDummyImage();

    try {
        const client = await Client.connect(SPACE_ID, { hf_token: HF_TOKEN });

        console.log(`\n==========================================`);
        console.log(`Testing: /predict_atlas (lung, mode=detailed)`);
        try {
            const result = await client.predict("/predict_atlas", {
                scan_type: "lung",
                mode: "detailed",
                mc_samples: 1,
                image_path: handle_file(dummyImage)
            });
            console.log(`✅ PASS`);
            console.log(Object.keys(result.data[0]));
        } catch (e) { console.log(`❌ FAIL: ${e.message}`); }

        console.log(`\n==========================================`);
        console.log(`Testing: /predict_atlas (ecg_image, mode=detailed)`);
        try {
            const result = await client.predict("/predict_atlas", {
                scan_type: "ecg_image",
                mode: "detailed",
                mc_samples: 1,
                image_path: handle_file(dummyImage)
            });
            console.log(`✅ PASS`);
            console.log(Object.keys(result.data[0]));
        } catch (e) { console.log(`❌ FAIL: ${e.message}`); }

    } catch (err) {
        console.error("Failed to connect to Gradio Client:", err.message);
    } finally {
        fs.unlinkSync(dummyImage);
    }
}

runTests();
