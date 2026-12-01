import io
import os

import numpy as np
import open_clip
import torch
from PIL import Image, ImageOps


# Benchmarked on public/PRODUCTS (leave-one-out, 135 images / 64 products):
#   YOLO crop + ViT-B-32 (old pipeline) : 44% top-1
#   whole image + ViT-L-14 + flip TTA   : 77% top-1, 91% top-3
# YOLO (COCO classes) was removed: it labelled toys as "book", "person",
# "refrigerator" and cropped away parts of the product.
MODEL_NAME = "ViT-L-14"
MODEL_PRETRAINED = "openai"


def pad_to_square(image, fill=(255, 255, 255)):
    """Letterbox so the CLIP center-crop never cuts off part of the product."""
    width, height = image.size
    side = max(width, height)
    canvas = Image.new("RGB", (side, side), fill)
    canvas.paste(image, ((side - width) // 2, (side - height) // 2))
    return canvas


class ToyAIEngine:

    def __init__(self):
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        # PyTorch uses only the physical cores by default; on this PC all 4
        # logical cores are faster (scan view ~9% faster, multi-item finder ~2x).
        torch.set_num_threads(os.cpu_count() or torch.get_num_threads())

        print(f"Loading CLIP {MODEL_NAME} ({MODEL_PRETRAINED})...")
        self.clip_model, _, self.preprocess = (
            open_clip.create_model_and_transforms(
                MODEL_NAME,
                pretrained=MODEL_PRETRAINED
            )
        )
        self.clip_model = self.clip_model.to(self.device).eval()

        print("AI model loaded. Running on:", self.device)

    @property
    def model_id(self):
        return f"{MODEL_NAME}/{MODEL_PRETRAINED}"

    def load_image(self, image_bytes):
        image = Image.open(io.BytesIO(image_bytes))
        # Phone photos store rotation in EXIF; apply it before embedding.
        image = ImageOps.exif_transpose(image)
        return image.convert("RGB")

    def _views(self, image):
        """Test-time augmentation: center-crop view + padded view."""
        return [image, pad_to_square(image)]

    @torch.no_grad()
    def generate_embedding(self, image):
        batch = torch.stack([self.preprocess(view) for view in self._views(image)])
        # Add horizontally flipped copies of every view.
        batch = torch.cat([batch, torch.flip(batch, dims=[3])]).to(self.device)

        features = self.clip_model.encode_image(batch)
        features = features / features.norm(dim=-1, keepdim=True)

        embedding = features.mean(dim=0)
        embedding = embedding / embedding.norm()

        return embedding.cpu().numpy().astype(np.float32)

    def embed_bytes(self, image_bytes):
        """Full-quality embedding (4 views, ~14 s on this CPU). Used for
        product reference photos, which are embedded once and kept."""
        return self.generate_embedding(self.load_image(image_bytes))

    # ---- fast path for scans: one view at a time (~3.5 s each on this CPU)

    @torch.no_grad()
    def encode_view(self, image):
        """Normalised embedding of a single view (no augmentation)."""
        batch = self.preprocess(image).unsqueeze(0).to(self.device)
        features = self.clip_model.encode_image(batch)
        features = features / features.norm(dim=-1, keepdim=True)
        return features[0].cpu().numpy().astype(np.float32)

    def scan_views(self, image):
        """Views tried in order for a scan: centre crop, then padded square.
        /recognize stops after the first one if the match is confident."""
        return [image, pad_to_square(image)]

    @staticmethod
    def combine(view_embeddings):
        embedding = np.mean(view_embeddings, axis=0)
        return (embedding / np.linalg.norm(embedding)).astype(np.float32)

    # Backwards-compatible name used by main.py
    def register_product_image(self, image_bytes):
        return self.embed_bytes(image_bytes).tolist()


def calculate_similarity(embedding1, embedding2):
    a = np.asarray(embedding1, dtype=np.float32)
    b = np.asarray(embedding2, dtype=np.float32)
    return float(np.dot(a, b))
