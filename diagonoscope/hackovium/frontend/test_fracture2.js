import { Client } from "@gradio/client";

async function test() {
    const client = await Client.connect("vianshah/diagnoscope-ai", { token: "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" });
    const b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    
    try {
        const result = await client.predict("/predict_fracture", { image_path: blob });
        const det = result.data[0].detections_image;
        if (det) {
            console.log("detections_image type:", typeof det, "length:", det.length);
            console.log("Prefix:", det.substring(0, 100));
        } else {
            console.log("No detections_image");
        }
    } catch (e) {
        console.error(e);
    }
}
test();
