"""Read UTF-8 queries from stdin and emit vectors in the bilingual manual index format."""

import json
import os
from functools import lru_cache
from pathlib import Path
import sys


@lru_cache(maxsize=1)
def _load(directory: Path):
    # Load weights once for an offline batch. A directory change invalidates the cached model.
    config = json.loads((directory / 'config.json').read_text(encoding='utf-8'))
    text = config.get('text_config', {})
    if (config.get('model_type') != 'qwen3_vl' or config.get('quantization', {}).get('bits') != 8
            or text.get('hidden_size') != 2048 or text.get('num_hidden_layers') != 28):
        raise ValueError('Local model configuration does not match Qwen3-VL-Embedding-2B-8bit')
    from mlx_embeddings import load
    return load(str(directory))


def encode(query: str) -> bytes:
    if not query.strip():
        raise ValueError('The query cannot be empty')
    directory = Path(os.environ.get('MAC50G_EMBED_MODEL') or '~/Models/Qwen3-VL-Embedding-2B-8bit').expanduser()
    if not directory.is_dir():
        raise FileNotFoundError(f'Local embedding model directory not found: {directory}')

    # Enforce offline loading before importing libraries. The search caller decides how to handle missing weights.
    os.environ.update(HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1',
                      HF_HUB_DISABLE_TELEMETRY='1', TOKENIZERS_PARALLELISM='false')
    model, processor = _load(directory.resolve())
    import mlx.core as mx
    import numpy as np

    # Match the independent text batches used for indexing. Omit retrieval prompts and cached positions.
    model.language_model._position_ids = None
    model.language_model._rope_deltas = None
    vector = np.asarray(model.embed([{'text': query}], processor).astype(mx.float32))
    if vector.shape != (1, 2048):
        raise ValueError(f'Embedding shape does not match the manual index: {vector.shape}')
    norm = np.linalg.norm(vector, axis=1, keepdims=True)
    if not np.isfinite(norm).all() or norm[0, 0] == 0:
        raise ValueError('Invalid embedding norm')
    return (vector / norm).astype('<f4').tobytes()


def queries():
    source = sys.stdin.buffer.read().decode('utf-8')
    if not sys.argv[1:]:
        return [source]
    if sys.argv[1:] != ['--batch']:
        raise ValueError('The only supported option is --batch')
    batch = json.loads(source)
    if not isinstance(batch, list) or not batch or not all(isinstance(s, str) and s.strip() for s in batch):
        raise ValueError('Batch input must be a nonempty array of strings')
    return batch


if __name__ == '__main__':
    try:
        # Native code may write to file descriptors directly. Isolate binary vectors from diagnostics.
        with os.fdopen(os.dup(1), 'wb') as output:
            os.dup2(2, 1)
            # Encode each query independently so padding cannot affect positions or rankings.
            for query in queries():
                output.write(encode(query))
    except Exception as error:
        sys.exit(f'Failed to encode the query: {error}')
