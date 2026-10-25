const data = [
  {
    "prediction": "yes",
    "segmented_base64": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
  },
  [
    {
      "image": {
        "path": "/tmp/gradio/3b3c/image.webp",
        "url": "https://vianshah-diagnoscope-ai.hf.space/gradio_api/file=/tmp/gradio/3b3c/image.webp"
      }
    }
  ]
];

function extractImages(data) {
    if (!data) return [];
    let images = [];

    if (typeof data === 'string' && data.length > 100) {
        const raw = data.includes(',') ? data.split(',')[1] : data;
        if (raw.startsWith('iVBOR') || raw.startsWith('/9j/')) {
            const ext = raw.startsWith('/9j/') ? 'image/jpeg' : 'image/png';
            images.push({ base64_data: raw, media_type: ext });
        } else if (data.startsWith('http')) {
            images.push({ url: data });
        }
    } else if (Array.isArray(data)) {
        for (const item of data) {
            images = images.concat(extractImages(item));
        }
    } else if (typeof data === 'object' && data !== null) {
        if (data.url && typeof data.url === 'string' && data.url.startsWith('http')) {
            images.push({ url: data.url });
        } else if (data.image && data.image.url && typeof data.image.url === 'string') {
            images.push({ url: data.image.url });
        } else {
            for (const key in data) {
                if (key.includes('original')) continue; 
                images = images.concat(extractImages(data[key]));
            }
        }
    }
    return images;
}

console.log(extractImages(data));
