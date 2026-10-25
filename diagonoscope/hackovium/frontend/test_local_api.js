import fs from 'fs';
import FormData from 'form-data';
import fetch from 'node-fetch';

async function testLocalApi() {
    const API_ROOT = 'http://127.0.0.1:8010/api/v1';
    
    // Create dummy image
    const base64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const buffer = Buffer.from(base64, "base64");
    fs.writeFileSync("dummy_test.png", buffer);

    try {
        const formData = new FormData();
        formData.append('scan_type', 'lung');
        formData.append('mc_samples', '1');
        formData.append('analysis_mode', 'detailed');
        formData.append('files', fs.createReadStream("dummy_test.png"));

        const response = await fetch(`${API_ROOT}/scans/analyze`, {
            method: 'POST',
            body: formData
        });

        if (!response.ok) {
            console.error("API Error", response.status);
            const text = await response.text();
            console.error(text);
            return;
        }

        const data = await response.json();
        console.log("Local API Output Keys:", Object.keys(data));
        if (data.results && data.results.length > 0) {
            console.log("data.results[0] keys:", Object.keys(data.results[0]));
            if (data.results[0].visuals) {
                console.log("data.results[0].visuals length:", data.results[0].visuals.length);
                console.log("data.results[0].visuals[0]:", Object.keys(data.results[0].visuals[0]));
            }
        }
    } catch (err) {
        console.error("Error connecting to local API:", err.message);
    } finally {
        fs.unlinkSync("dummy_test.png");
    }
}

testLocalApi();
