"""Rebuild embeddings for every stored image with the current model, then
report leave-one-out accuracy for calibrating the thresholds.

    python reindex.py            # back up, re-embed, evaluate
    python reindex.py --eval     # evaluate only
"""
import sys
import time

import numpy as np

import inventory


def reembed():
    from ai_engine import ToyAIEngine

    ai = ToyAIEngine()
    inventory.migrate_if_needed(ai.embed_bytes, ai.model_id)
    print("Backup written:", inventory.backup_db())

    start = time.time()
    summary = inventory.reindex(ai.embed_bytes, ai.model_id)
    print(f"Re-embedded {summary['reembedded']} images in {time.time() - start:.0f}s; "
          f"imported={summary['imported']} missing={summary['missing_files']} failed={summary['failed']}")


def evaluate():
    products = inventory._load()
    vectors, owners = [], []
    for idx, product in enumerate(products):
        for image in product.get("images", []):
            vectors.append(image["embedding"])
            owners.append(idx)
    E = np.asarray(vectors, dtype=np.float32)
    L = np.asarray(owners)
    S = E @ E.T
    np.fill_diagonal(S, -9)

    correct = top3 = total = 0
    rows = []
    for i in range(len(E)):
        if (L == L[i]).sum() < 2:
            continue  # no other reference image of this product to find
        total += 1
        best = np.full(len(products), -1.0)
        np.maximum.at(best, L, S[i])
        order = np.argsort(-best)
        top3 += L[i] in order[:3]
        correct += order[0] == L[i]
        rows.append((best[order[0]], best[order[0]] - best[order[1]], order[0] == L[i]))

    print(f"Leave-one-out: top-1 {correct / total:.1%}  top-3 {top3 / total:.1%}  ({total} queries)")

    R = np.asarray(rows)
    confident = (R[:, 0] >= inventory.MATCH_THRESHOLD) & (R[:, 1] >= inventory.AMBIGUITY_MARGIN)
    print(f"With MATCH_THRESHOLD={inventory.MATCH_THRESHOLD} AMBIGUITY_MARGIN={inventory.AMBIGUITY_MARGIN}: "
          f"confident-correct {(confident & (R[:, 2] == 1)).mean():.1%}, "
          f"confident-wrong {(confident & (R[:, 2] == 0)).mean():.1%}, "
          f"flagged {(~confident).mean():.1%}")


if __name__ == "__main__":
    if "--eval" not in sys.argv:
        reembed()
    evaluate()
