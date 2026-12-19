# PPE evaluation and conditional retraining plan

The current checkpoint has five classes: `hairnet`, `mask`, `no_hairnet`, `no_mask`, and `person`. Its training data and a labeled webcam holdout were not found in this project. A high person confidence does not establish PPE detection capability. The separate experimental face classifier is not validated for safety decisions and cannot assess hairnets. Do not change production thresholds or replace the checkpoint based on these diagnostics.

## Evaluation data

1. Obtain explicit participant consent and an approved storage and deletion policy. Collect representative webcam frames in all four mask/hairnet combinations, including different people, cameras, distances, poses, lighting, occlusion, and actual deployment settings. Mark PPE state unknown if it cannot be seen clearly; do not infer absence from invisibility. Avoid near-duplicate frames dominating the test set.
2. Annotate person and visible PPE regions with the checkpoint's exact five class names and consistent bounding-box rules. Review labels independently, especially `no_mask` and `no_hairnet`; record image dimensions, subject/session identifiers, and visibility. Audit class counts, box sizes, incorrect labels, and missing or contradictory labels. Retain an untouched independent holdout.
3. Split by person and recording session (and site when possible), never by random adjacent frames. Keep each subject out of more than one split; audit hashes and near duplicates across splits. Document the distribution of all four combinations and each class in train, validation and test sets.
4. Run `scripts/compare_ppe_inference.py` on consented project-local images. It independently evaluates 640, 960 and 1280 input sizes at confidence 0.05, 0.10, 0.15, 0.25 and 0.40; it also runs person and upper-person crops if it finds a sufficiently confident person. Results are post-NMS candidates, not raw model logits. Capture representative repeated-run latency on the intended deployment hardware, including preprocessing and crops. Keep reports and images private.
5. Compare detections with ground-truth boxes using a documented IoU matching rule. Report per-class precision, recall, confusion, false positives and misses, stratified by PPE combination, box size and conditions; report confidence intervals and sample counts. Evaluate three-second event recall, false alerts per person-hour, alert latency, recovery, and ID switches on separate labeled video sequences. A classification on an empty or obscured region is not evidence of a missing item. Validate the face classifier separately on labeled faces before considering any integration; it cannot establish hairnet status.

## Conditional Google Colab GPU training

Only consider retraining if the held-out evaluation demonstrates insufficient detection and the data audit supports it. Do not alter the production checkpoint. Prepare a private data archive with YOLO image/label directories and a dataset YAML with `names: {0: hairnet, 1: mask, 2: no_hairnet, 3: no_mask, 4: person}` and paths for the subject-disjoint train, validation, and test splits. Verify the labels use the same order and normalized YOLO coordinates. Upload data only to storage approved by the participants; restrict access and remove it after the agreed retention period.

In a private Colab runtime with a GPU selected, install a pinned, reviewed Ultralytics version compatible with the current project (the inspected local version is 8.4.189). Upload a copy of the existing checkpoint and dataset, verify file hashes, and record runtime versions and GPU. Example commands, after substituting private paths:

```python
%pip install ultralytics==8.4.189
from ultralytics import YOLO
model = YOLO('/content/private/best.pt')  # copy; never the production file
model.train(data='/content/private/dataset.yaml', imgsz=640, epochs=100,
            batch=-1, patience=20, seed=42, project='/content/private/runs',
            name='ppe_candidate', device=0)
```

Treat these settings as a starting experiment, not validated recommendations. Record hyperparameters, data version, random seed, resource use, losses and class-specific metrics. Compare the candidate against the unchanged baseline on the same untouched holdout and with the same matching procedure; investigate dataset leakage and subgroup failures. Evaluate 960/1280 only when resource and latency budgets allow. Export and retain the candidate, evaluation report, label audit, configuration, and checkpoint hashes separately. Do not deploy, replace weights, lower production thresholds, or integrate the experimental classifier without explicit approval and a documented safety review.
