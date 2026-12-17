import { QUESTION_IMAGES_BUCKET, DEFAULT_MAX_IMAGE_SIZE_MB } from "../lib/config.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { state } from "../state/store.js";

export function fileToCompressedDataUrl(file, maxDim = 900) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Gagal membaca file gambar."));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error("Format gambar tidak dapat diproses."));
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w > h) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          } else {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

const ALLOWED_IMAGE_MIME_TO_EXT = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
};

export async function uploadImageToStorage(file, folder = "general", maxDim = 900) {
  if (!file || !ALLOWED_IMAGE_MIME_TO_EXT[file.type]) {
    throw new Error("Format gambar tidak didukung. Hanya file JPG, PNG, atau WEBP yang diizinkan.");
  }

  const maxMB = Number(state.settings.maxImageSizeMB || DEFAULT_MAX_IMAGE_SIZE_MB);
  if (file.size > maxMB * 1024 * 1024) {
    throw new Error(`Ukuran gambar melebihi batas maksimal ${maxMB} MB.`);
  }

  const supabaseClient = getSupabaseClient();
  const ext = ALLOWED_IMAGE_MIME_TO_EXT[file.type];
  const safeFolder = String(folder || "general").replace(/[^a-z0-9_-]/gi, "") || "general";
  const path = `${safeFolder}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;

  if (supabaseClient && supabaseClient.storage) {
    try {
      const { error: upErr } = await supabaseClient.storage
        .from(QUESTION_IMAGES_BUCKET)
        .upload(path, file, { cacheControl: "3600", upsert: false, contentType: file.type });
      if (!upErr) {
        const { data: pub } = supabaseClient.storage.from(QUESTION_IMAGES_BUCKET).getPublicUrl(path);
        if (pub?.publicUrl) {
          return pub.publicUrl;
        }
      }
    } catch (_) {}
  }

  return await fileToCompressedDataUrl(file, maxDim);
}
