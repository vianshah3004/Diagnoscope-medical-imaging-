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
            const data = result.data[0];
            
            console.log("Keys:", Object.keys(data));
            if (data.xai) {
                console.log("data.xai TYPE:", typeof data.xai);
                if (typeof data.xai === 'string') {
                    console.log("data.xai substring:", data.xai.slice(0, 50));
                } else if (typeof data.xai === 'object') {
                    console.log("data.xai keys:", Object.keys(data.xai));
                    console.log("data.xai:", data.xai);
                }
            } else {
                console.log("data.xai is MISSING");
            }

            if (data.gradcam) {
                console.log("data.gradcam TYPE:", typeof data.gradcam);
            }
            
            console.log("prediction:", data.predicted_label);
        } catch (e) { console.log(`❌ FAIL: ${e.message}`); }

    } catch (err) {
        console.error("Failed to connect to Gradio Client:", err.message);
    } finally {
        fs.unlinkSync(dummyImage);
    }
}

runTests();
