# Desktop pet Chinese emotion classifier

The weights in `emotion-v1.json` were trained from the MIT-licensed [Chinese Multi-Emotion Dialogue Dataset by Cheng-Yen Lin](https://huggingface.co/datasets/Johnson8187/Chinese_Multi-Emotion_Dialogue_Dataset/tree/f3854f9489071a4dc0bb69f2366d95095837ce68). The runtime asset contains feature weights and character variants. The original dialogue CSV stays outside the app.

To regenerate the weights, download `data.csv` from the pinned revision and run:

```text
uv run --with scikit-learn==1.9.1 --with opencc-python-reimplemented==0.1.7 python tools/train_desktop_pet_emotion.py data.csv assets/desktop-pet/emotion-v1.json
```

The model detects four classes. Unsupported and uncertain classifications use the existing desktop-pet appearance. It is an expressive effect for the desktop pet.
