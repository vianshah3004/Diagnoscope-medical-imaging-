import { runAI } from '../server/ai.js';

export default function treatment(req, res) {
    return runAI(req, res, 'treatment');
}
