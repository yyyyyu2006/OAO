"""Rebuild the small local classifier from the pinned CSV described in its notice."""

import csv
import json
import re
import sys
from collections import defaultdict

from opencc import OpenCC
from sklearn.feature_extraction.text import CountVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import classification_report
from sklearn.model_selection import train_test_split

LABELS = {"開心語調": "happy", "悲傷語調": "sad", "憤怒語調": "angry"}
converter = OpenCC("t2s")


def features(text):
    text = re.sub(r"[\s\W_]+", "", text.lower())
    return [text[i:i + n] for n in (1, 2, 3) for i in range(len(text) - n + 1)]


with open(sys.argv[1], encoding="utf-8-sig", newline="") as source:
    records = defaultdict(set)
    for row in csv.DictReader(source):
        records[converter.convert(row["text"])].add(LABELS.get(row["emotion"].strip(), "default"))

texts = [text for text, labels in records.items() if text and len(labels) == 1]
labels = [next(iter(records[text])) for text in texts]
train, test, train_labels, test_labels = train_test_split(
    texts, labels, test_size=0.2, random_state=17, stratify=labels
)
vectorizer = CountVectorizer(analyzer=features, binary=True, min_df=3, max_features=8000)
fit = LogisticRegression(C=0.65, max_iter=1000, class_weight="balanced")
fit.fit(vectorizer.fit_transform(train), train_labels)
print(classification_report(test_labels, fit.predict(vectorizer.transform(test))))
for sample in (
    "太好了！我真的好开心，终于见到你了！",
    "对不起，我真的很难过，好想哭。",
    "你怎么能这样骗我！气死我了！",
    "我明天下午三点到车站。",
    "你竟然还敢这么做，太过分了！",
):
    print(sample, dict(zip(fit.classes_, fit.predict_proba(vectorizer.transform([sample]))[0].round(2))))

def simplify_weights():
    # Include variant glyphs found in the source, so both scripts share weights.
    with open(sys.argv[1], encoding="utf-8-sig", newline="") as source:
        chars = set("".join(row["text"] for row in csv.DictReader(source)))
    converted = {char: converter.convert(char) for char in chars}
    return {char: value for char, value in sorted(converted.items()) if len(value) == 1 and value != char}


with open(sys.argv[2], "w", encoding="utf-8") as target:
    json.dump({
        "labels": fit.classes_.tolist(),
        "bias": fit.intercept_.round(4).tolist(),
        "terms": {
            term: fit.coef_[:, i].round(4).tolist()
            for i, term in sorted(enumerate(vectorizer.get_feature_names_out()), key=lambda entry: entry[1])
        },
        "variants": simplify_weights(),
    }, target, ensure_ascii=False, separators=(",", ":"))
    target.write("\n")
