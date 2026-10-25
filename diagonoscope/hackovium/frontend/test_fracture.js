import { Client } from "@gradio/client";

async function test() {
    console.log("Testing: /predict_fracture");
    const client = await Client.connect("vianshah/diagnoscope-ai", { token: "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" });
    
    // create dummy 1x1 png file
    const b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    
    try {
        const result = await client.predict("/predict_fracture", { image_path: blob });
        console.log("result.data length:", result.data.length);
        console.log("JSON KEYS:", Object.keys(result.data[0]));
        console.log("Gallery:", JSON.stringify(result.data[1]).substring(0, 500));
    } catch (e) {
        console.error(e);
    }
}
test();
