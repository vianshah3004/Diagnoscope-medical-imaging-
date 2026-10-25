import { Client } from "@gradio/client";
import fs from "fs";

const HF_TOKEN = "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";
const SPACE_ID = "vianshah/diagnoscope-ai";

async function createDummyImage() {
    // Create a 1x1 black pixel PNG for testing
    const base64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const buffer = Buffer.from(base64, "base64");
    fs.writeFileSync("dummy_test.png", buffer);
    return "dummy_test.png";
}

async function runTests() {
    console.log("Starting Image API Tests...\n");
    try {
        const client = await Client.connect(SPACE_ID, { hf_token: HF_TOKEN });
        
        const dummyImage = await createDummyImage();
        
        console.log("==========================================");
        console.log("Test: /predict_tumor with Image");
        console.log("Uploading dummy_test.png...");

        // Gradio Client handles files automatically when passed as Blobs or buffers (in Node). 
        // For @gradio/client in Node, we can pass a native File or Blob.
        // Or we can use the helper function handle_file().
        import("@gradio/client").then(async ({ handle_file }) => {
            const fileInput = handle_file(dummyImage);
            
            try {
                const result = await client.predict("/predict_tumor", {
                    image_path: fileInput
                });
                console.log("\n✅ PASS");
                console.log("Output Type:", typeof result.data[0]);
                console.log("Output Structure:", JSON.stringify(result.data[0], null, 2).slice(0, 1000) + "...");
            } catch (e) {
                console.log("\n❌ FAIL");
                console.log("Error:", e.message);
            }
            console.log("==========================================\n");
            
            // Clean up
            fs.unlinkSync(dummyImage);
        });

    } catch (err) {
        console.error("Failed to connect to Gradio Client:", err.message);
    }
}

runTests();
