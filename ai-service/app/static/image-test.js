"use strict";

const form = document.getElementById("test-form");
const fileInput = document.getElementById("image-file");
const runButton = document.getElementById("run");
const status = document.getElementById("status");
const results = document.getElementById("results");
const original = document.getElementById("original");
const annotated = document.getElementById("annotated");
const rows = document.getElementById("objects");
const maxBytes = Number(document.documentElement.dataset.maxUploadBytes);
const maxPixels = Number(document.documentElement.dataset.maxImagePixels);

function clearResults() {
  results.hidden = true;
  rows.replaceChildren();
  for (const canvas of [original, annotated]) {
    canvas.width = 0;
    canvas.height = 0;
  }
  document.getElementById("summary").textContent = "";
  document.getElementById("notice").textContent = "";
}

function showStatus(message, error = false) {
  status.textContent = message;
  status.dataset.error = String(error);
}

fileInput.addEventListener("change", () => {
  clearResults();
  showStatus("Ready to test the selected image. Confirm permission, then run detection.");
});

function renderPredictions(data, bitmap) {
  if (data.image_width !== bitmap.width || data.image_height !== bitmap.height) {
    throw new Error("Browser/server orientation or dimensions differ. Export an upright JPEG/PNG and retry.");
  }
  for (const canvas of [original, annotated]) {
    canvas.width = data.image_width;
    canvas.height = data.image_height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0);
  }
  const context = annotated.getContext("2d");
  const scale = Math.max(1, data.image_width / 640);
  const fontSize = Math.round(14 * scale);
  context.lineWidth = 2 * scale;
  context.font = `${fontSize}px system-ui, sans-serif`;
  for (const object of data.objects) {
    const box = object.bounding_box;
    const row = document.createElement("tr");
    const values = [object.class_name, object.class_id,
      `${(object.confidence * 100).toFixed(1)}% (${object.confidence.toFixed(4)})`,
      box.x1.toFixed(2), box.y1.toFixed(2), box.x2.toFixed(2), box.y2.toFixed(2)];
    for (const value of values) {
      const cell = document.createElement("td");
      cell.textContent = String(value);
      row.appendChild(cell);
    }
    rows.appendChild(row);
    context.strokeStyle = "#60e0bd";
    context.strokeRect(box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1);
    const label = `${object.class_name} ${(object.confidence * 100).toFixed(1)}%`;
    const labelWidth = context.measureText(label).width + 8;
    const labelY = Math.max(0, box.y1 - fontSize - 8);
    context.fillStyle = "#101820";
    context.fillRect(box.x1, labelY, labelWidth, fontSize + 8);
    context.fillStyle = "#e8eff4";
    context.fillText(label, box.x1 + 4, labelY + fontSize + 1);
  }
  document.getElementById("summary").textContent =
    `${data.objects.length} raw objects · ${data.image_width} × ${data.image_height} pixels · ${data.inference_duration_ms.toFixed(1)} ms prediction time`;
  document.getElementById("notice").textContent = data.safety_notice;
  results.hidden = false;
  showStatus(data.objects.length
    ? "Detection complete. Inspect each raw prediction manually."
    : "No objects passed the model threshold. This is not evidence of compliance or missing PPE.");
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  clearResults();
  const file = fileInput.files[0];
  if (!file || !["image/jpeg", "image/png"].includes(file.type)) {
    showStatus("Choose a JPEG or PNG image.", true);
    return;
  }
  if (file.size === 0 || file.size > maxBytes) {
    showStatus(`Image must be nonempty and at most ${maxBytes} bytes.`, true);
    return;
  }
  runButton.disabled = true;
  fileInput.disabled = true;
  let bitmap;
  try {
    showStatus("Checking image and running local model…");
    bitmap = await createImageBitmap(file, { imageOrientation: "none" });
    if (bitmap.width * bitmap.height > maxPixels) {
      throw new Error(`Image exceeds the ${maxPixels} pixel limit.`);
    }
    const upload = new FormData();
    upload.append("file", file);
    const response = await fetch("/api/v1/detect/image", {
      method: "POST", body: upload, cache: "no-store"
    });
    const data = await response.json();
    if (!response.ok) {
      const detail = data.detail;
      throw new Error(typeof detail === "string" ? detail : detail?.message || `Request failed (${response.status}).`);
    }
    renderPredictions(data, bitmap);
  } catch (error) {
    clearResults();
    showStatus(error instanceof Error ? error.message : "Image test failed.", true);
  } finally {
    bitmap?.close();
    runButton.disabled = false;
    fileInput.disabled = false;
  }
});
