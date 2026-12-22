import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { Client } from '@gradio/client';
import { runAI } from './ai.js';

test('proxy routes scans and treatment and hides upstream errors', async t => {
    const headers = { 'x-atlas-request': '1' };
    const req = { method: 'POST', headers, body: Buffer.from('sample') };
    const res = { setHeader() {}, end(value) { this.json = JSON.parse(value); } };
    const predict = t.mock.fn(async () => ({ data: [{ prediction: 'mock' }, []] }));
    const connect = t.mock.method(Client, 'connect', async () => ({ predict }));
    for (const [scan, ext, route] of [
        ['brain','jpg','tumor'], ['fracture','png','fracture'], ['diabetic_retinopathy','jpeg','dr'],
        ['lung','dcm','atlas'], ['skin','jpg','atlas'], ['ecg','png','atlas'], ['ecg','csv','ecg']
    ]) {
        req.url = '/api/predict?scanType=' + scan + '&ext=' + ext;
        await runAI(req, res, 'predict', 'fake');
        assert.equal(res.statusCode, 200);
        const [path, args] = predict.mock.calls.at(-1).arguments;
        assert.equal(path, '/predict_' + route);
        assert.equal(await (args.image_path || args.file_path).text(), 'sample');
        if (route === 'atlas') assert.equal(args.scan_type, scan === 'ecg' ? 'ecg_image' : scan);
    }
    req.url = '/api/predict?scanType=unknown&ext=png';
    await runAI(req, res, 'predict', 'fake');
    assert.equal(res.statusCode, 400);
    req.body = { disease: 'test', predicted_class: 'sample', confidence: 1 };
    await runAI(req, res, 'treatment', '');
    assert.equal(res.statusCode, 503);
    await runAI(req, res, 'treatment', 'fake');
    assert.equal(predict.mock.calls.at(-1).arguments[0], '/fetch_treatment_plan');
    assert.equal(res.json.treatment_plan.prediction, 'mock');
    connect.mock.mockImplementation(() => { throw new Error('fake'); });
    await runAI(req, res, 'treatment', 'fake');
    assert.equal(res.statusCode, 502);
    assert.ok(!res.json.detail.includes('fake'));
});
