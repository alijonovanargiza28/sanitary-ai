"""Offline diagnostic. Input images must be consented and inside SafeVision-AI.

Usage: .venv/bin/python scripts/compare_ppe_inference.py ../path/to/image.jpg
Each confidence threshold is evaluated independently after model NMS.
Output contains no measured accuracy: manually labeled ground truth is required.
"""
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'ai-service'))
from app.runtime import configure_runtime
configure_runtime()

import cv2
import numpy as np
from ultralytics import YOLO, settings

EXPECTED = {0: 'hairnet', 1: 'mask', 2: 'no_hairnet', 3: 'no_mask', 4: 'person'}
THRESHOLDS = (.05, .10, .15, .25, .40)


def main():
    if len(sys.argv) < 2:
        raise SystemExit('Supply consented image paths inside SafeVision-AI')
    paths = [Path(arg).resolve(strict=True) for arg in sys.argv[1:]]
    if any(not p.is_relative_to(ROOT) or not p.is_file() for p in paths):
        raise SystemExit('Inputs must be files inside SafeVision-AI')
    settings.update({'sync': False})
    model = YOLO(str(ROOT / 'ai-service/models/best.pt'), task='detect')
    if model.task != 'detect' or model.names != EXPECTED:
        raise SystemExit('Unexpected checkpoint class mapping')
    cascade = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_default.xml')
    mask_path = ROOT / 'ai-service/models/mask-classifier.onnx'
    classifier = cv2.dnn.readNetFromONNX(str(mask_path)) if mask_path.is_file() else None
    model.predict(source=np.zeros((64, 64, 3), dtype=np.uint8), imgsz=640, conf=.05, device='cpu', verbose=False, save=False)
    output = {'mapping': model.names, 'notice': 'Exploratory post-NMS candidates; no accuracy or safety claim.', 'images': []}
    for path in paths:
        image = cv2.imread(str(path))
        if image is None:
            raise SystemExit('Unreadable image: ' + path.name)
        record = {'file': path.name, 'dimensions': [image.shape[1], image.shape[0]], 'runs': []}
        for size in (640, 960, 1280):
            def predict(crop, scope):
                lowest = []
                for threshold in THRESHOLDS:
                    start = time.perf_counter()
                    result = model.predict(source=crop, imgsz=size, conf=threshold, iou=.45, agnostic_nms=False,
                                           device='cpu', verbose=False, save=False)[0]
                    elapsed = (time.perf_counter() - start) * 1000
                    objects = [{'class': EXPECTED[int(row[5])], 'confidence': round(float(row[4]), 4),
                                'box': [round(float(v), 1) for v in row[:4]]} for row in result.boxes.data.cpu().tolist()]
                    if threshold == .05:
                        lowest = objects
                    record['runs'].append({'scope': scope, 'size': size, 'threshold': threshold,
                                           'latency_ms': round(elapsed, 1), 'candidates': objects})
                return lowest
            objects = predict(image, 'full_frame')
            people = [o for o in objects if o['class'] == 'person' and o['confidence'] >= .6]
            for index, person in enumerate(people[:8]):
                x1,y1,x2,y2 = (int(v) for v in person['box'])
                x1,y1=max(0,x1),max(0,y1);x2,y2=min(image.shape[1],x2),min(image.shape[0],y2)
                if x2 <= x1 or y2 <= y1:
                    continue
                crop = image[y1:y2, x1:x2]
                predict(crop, f'person_{index+1}')
                predict(crop[:max(1,int(crop.shape[0]*.45)),:], f'head_{index+1}')
        faces_result = {'available': classifier is not None and not cascade.empty(), 'faces': []}
        if faces_result['available']:
            start = time.perf_counter()
            faces = cascade.detectMultiScale(cv2.cvtColor(image,cv2.COLOR_BGR2GRAY),1.1,5,minSize=(30,30))
            for x,y,w,h in faces:
                face=cv2.cvtColor(image[y:y+h,x:x+w],cv2.COLOR_BGR2RGB)
                blob=cv2.resize(face,(224,224)).astype(np.float32)/127.5-1
                classifier.setInput(blob[None]);scores=classifier.forward().ravel()
                faces_result['faces'].append({'box_xywh':[int(x),int(y),int(w),int(h)],'mask_score':float(scores[0]),'no_mask_score':float(scores[1])})
            faces_result['latency_ms']=round((time.perf_counter()-start)*1000,1)
        record['face_classifier']=faces_result
        output['images'].append(record)
    print(json.dumps(output, indent=2))

if __name__ == '__main__':
    main()
