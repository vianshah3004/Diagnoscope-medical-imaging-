const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
function extractImages(data) {
    let images = [];
    if (typeof data === 'string' && data.length > 100) {
        console.log("length:", data.length);
        const raw = data.includes(',') ? data.split(',')[1] : data;
        console.log("raw starts with:", raw.substring(0, 10));
        if (raw.startsWith('iVBOR') || raw.startsWith('/9j/')) {
            const ext = raw.startsWith('/9j/') ? 'image/jpeg' : 'image/png';
            images.push({ base64_data: raw, media_type: ext });
        }
    }
    return images;
}
console.log(extractImages(data));
