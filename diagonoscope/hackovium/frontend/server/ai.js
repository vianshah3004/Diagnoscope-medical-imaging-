import { Client } from '@gradio/client';
import { Buffer, File } from 'node:buffer';
import process from 'node:process';

const endpoints = new Map([
    ['brain', '/predict_tumor'],
    ['fracture', '/predict_fracture'],
    ['diabetic_retinopathy', '/predict_dr']
]);

function prediction(url, bytes) {
    const query = new URL(url, 'http://localhost').searchParams;
    const scan = query.get('scanType');
    const ext = query.get('ext');
    const samples = Number(query.get('mcSamples') ?? 1);
    if (!Buffer.isBuffer(bytes) || !bytes.length) return;
    const file = new File([bytes], 'scan.' + ext);
    if (scan === 'ecg' && ['txt', 'csv', 'dat'].includes(ext)) {
        return ['/predict_ecg', { file_path: file }];
    }
    if (!['jpg', 'jpeg', 'png', 'dcm'].includes(ext)) return;
    if (endpoints.has(scan)) return [endpoints.get(scan), { image_path: file }];
    if (!['lung', 'skin', 'ecg'].includes(scan) || !Number.isInteger(samples) || samples < 1 || samples > 100) return;
    return ['/predict_atlas', {
        scan_type: scan === 'ecg' ? 'ecg_image' : scan,
        image_path: file, mode: 'detailed', mc_samples: samples
    }];
}

function treatment(body) {
    const { disease, predicted_class, confidence, doctor_notes = '' } = body || {};
    if (![disease, predicted_class, doctor_notes].every(value => typeof value === 'string')) return;
    if (!['number', 'string'].includes(typeof confidence)) return;
    return ['/fetch_treatment_plan', { result_data: { disease, predicted_class, confidence, doctor_notes } }];
}

export async function runAI(req, res, action, token = process.env.HF_TOKEN) {
    res.setHeader('Cache-Control', 'no-store');
    function send(status, payload) {
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(payload));
    }
    if (req.method !== 'POST') return send(405, { detail: 'POST required.' });
    if (req.headers['x-atlas-request'] !== '1' || req.headers['sec-fetch-site'] === 'cross-site') {
        return send(403, { detail: 'Request denied.' });
    }
    let args;
    try {
        let body = req.body;
        if (body === undefined) {
            const chunks = [];
            let size = 0;
            for await (const chunk of req) {
                size += chunk.length;
                if (size > 4500000) return send(413, { detail: 'Upload too large.' });
                chunks.push(chunk);
            }
            body = Buffer.concat(chunks);
        }
        if (action === 'treatment') {
            if (Buffer.isBuffer(body) || typeof body === 'string') body = JSON.parse(body.toString());
            args = treatment(body);
        } else {
            args = prediction(req.url, body);
        }
    } catch {
        return send(400, { detail: 'Invalid request body.' });
    }
    if (!args) return send(400, { detail: 'Unsupported scan or invalid input.' });
    if (!token) return send(503, { detail: 'Configure HF_TOKEN on the server.' });
    try {
        const client = await Client.connect('vianshah/diagnoscope-ai', { token });
        const { data } = await client.predict(...args);
        if (data?.[0] == null) throw new Error('Empty response');
        send(200, action === 'treatment' ? { treatment_plan: data[0] } : { data });
    } catch {
        send(502, { detail: 'Hugging Face request failed. Check Space availability and server token access.' });
    }
}
