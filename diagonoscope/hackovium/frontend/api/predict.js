import { runAI } from '../server/ai.js';

export default function predict(req, res) {
    return runAI(req, res, 'predict');
}
