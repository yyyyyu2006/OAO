'use strict';

let model;

function classifyEmotion(data, text) {
    const input = Array.from(text.slice(0, 600).toLowerCase(), char =>
        Object.hasOwn(data.variants, char) ? data.variants[char] : char
    ).filter(char => /[\p{L}\p{N}]/u.test(char));
    if (input.length < 4) return 'default';

    const scores = [...data.bias];
    const seen = new Set();
    for (let index = 0; index < input.length; index++) {
        for (let size = 1; size <= 3 && index + size <= input.length; size++) {
            const term = input.slice(index, index + size).join('');
            if (seen.has(term) || !Object.hasOwn(data.terms, term)) continue;
            seen.add(term);
            data.terms[term].forEach((weight, label) => { scores[label] += weight; });
        }
    }
    if (seen.size < 4) return 'default';
    const ranked = scores.map((score, index) => ({ label: data.labels[index], score }))
        .sort((a, b) => b.score - a.score);
    const best = ranked[0];
    const confidence = 1 / ranked.reduce((sum, item) => sum + Math.exp(item.score - best.score), 0);
    return confidence >= 0.65 && best.score - ranked[1].score >= 0.7 ? best.label : 'default';
}

self.onmessage = async ({ data: { id, text } }) => {
    try {
        model ||= fetch(new URL('../../assets/desktop-pet/emotion-v1.json', self.location.href)).then(response => {
            if (!response.ok) throw new Error('Emotion model unavailable');
            return response.json();
        });
        self.postMessage({ id, label: classifyEmotion(await model, text) });
    } catch {
        model = null;
        self.postMessage({ id, label: 'default' });
    }
};
