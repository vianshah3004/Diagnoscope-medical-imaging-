import { Client } from "@gradio/client";

const TOKEN = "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";
const SPACE = "vianshah/diagnoscope-ai";

// Use a tiny valid PNG for testing
const b64 = "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVQYV2P8z8BQz0AEYBxVOHIUAgBGWAgE/dLkFAAAAABJRU5ErkJggg==";

async function makeBlob() {
    return await (await fetch(`data:image/png;base64,${b64}`)).blob();
}

async function testEndpoint(name, endpoint, args) {
    console.log(`\n========== ${name} ==========`);
    try {
        const client = await Client.connect(SPACE, { token: TOKEN });
        const result = await client.predict(endpoint, args);
        
        console.log(`result.data length: ${result.data.length}`);
        
        // Inspect data[0] (JSON)
        const json = result.data[0];
        if (typeof json === 'string') {
            const parsed = JSON.parse(json);
            console.log(`JSON keys: ${Object.keys(parsed).join(', ')}`);
            // Check for [Image Extracted] markers
            const jsonStr = JSON.stringify(parsed);
            const extractedCount = (jsonStr.match(/\[Image Extracted\]/g) || []).length;
            console.log(`"[Image Extracted]" markers in JSON: ${extractedCount}`);
            // Check for remaining base64
            const b64Count = (jsonStr.match(/iVBOR/g) || []).length + (jsonStr.match(/\/9j\//g) || []).length;
            console.log(`Remaining base64 images in JSON: ${b64Count}`);
        } else if (typeof json === 'object') {
            console.log(`JSON (object) keys: ${Object.keys(json).join(', ')}`);
        }
        
        // Inspect data[1] (Gallery)
        const gallery = result.data[1];
        if (Array.isArray(gallery)) {
            console.log(`Gallery length: ${gallery.length}`);
            gallery.forEach((item, i) => {
                if (typeof item === 'object' && item !== null) {
                    const keys = Object.keys(item);
                    console.log(`  Gallery[${i}] keys: ${keys.join(', ')}`);
                    if (item.image) {
                        console.log(`    .image type: ${typeof item.image}`);
                        if (typeof item.image === 'object') {
                            console.log(`    .image keys: ${Object.keys(item.image).join(', ')}`);
                            if (item.image.url) console.log(`    .image.url prefix: ${item.image.url.substring(0, 80)}...`);
                        }
                    }
                    if (item.url) {
                        console.log(`    .url prefix: ${String(item.url).substring(0, 80)}...`);
                    }
                } else {
                    console.log(`  Gallery[${i}] type: ${typeof item}, value prefix: ${String(item).substring(0, 60)}`);
                }
            });
        } else {
            console.log(`Gallery type: ${typeof gallery}, value: ${String(gallery).substring(0, 100)}`);
        }
    } catch (e) {
        console.error(`ERROR: ${e.message}`);
    }
}

async function main() {
    const blob = await makeBlob();
    
    // Test lung
    await testEndpoint("LUNG (Atlas)", "/predict_atlas", {
        scan_type: "lung", mode: "detailed", mc_samples: 1, image_path: blob
    });
    
    // Test skin
    await testEndpoint("SKIN (Atlas)", "/predict_atlas", {
        scan_type: "skin", mode: "detailed", mc_samples: 1, image_path: blob
    });
    
    // Test DR
    await testEndpoint("DIABETIC RETINOPATHY", "/predict_dr", {
        image_path: blob
    });
    
    // Test tumor
    await testEndpoint("TUMOR", "/predict_tumor", {
        image_path: blob
    });
    
    console.log("\n========== ALL TESTS COMPLETE ==========");
}

main();
