"""从标准输入读取 UTF-8 查询，输出一个与双语手册索引同格式的向量。"""

import json
import os
from functools import lru_cache
from pathlib import Path
import sys


@lru_cache(maxsize=1)
def _load(directory: Path):
    # 批量离线评测只加载一次本机权重，切换目录后不沿用上一份模型。
    config = json.loads((directory / 'config.json').read_text(encoding='utf-8'))
    text = config.get('text_config', {})
    if (config.get('model_type') != 'qwen3_vl' or config.get('quantization', {}).get('bits') != 8
            or text.get('hidden_size') != 2048 or text.get('num_hidden_layers') != 28):
        raise ValueError('本机模型配置与 Qwen3-VL-Embedding-2B-8bit 不匹配')
    from mlx_embeddings import load
    return load(str(directory))


def encode(query: str) -> bytes:
    if not query.strip():
        raise ValueError('查询不能为空')
    directory = Path(os.environ.get('MAC50G_EMBED_MODEL') or '~/Models/Qwen3-VL-Embedding-2B-8bit').expanduser()
    if not directory.is_dir():
        raise FileNotFoundError(f'找不到本机向量模型目录 {directory}')

    # 在导入模型库前禁止联网，缺少本机权重时由检索端决定如何降级。
    os.environ.update(HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1',
                      HF_HUB_DISABLE_TELEMETRY='1', TOKENIZERS_PARALLELISM='false')
    model, processor = _load(directory.resolve())
    import mlx.core as mx
    import numpy as np

    # 与建库时的独立文本批次保持一致，不加检索提示词或沿用位置缓存。
    model.language_model._position_ids = None
    model.language_model._rope_deltas = None
    vector = np.asarray(model.embed([{'text': query}], processor).astype(mx.float32))
    if vector.shape != (1, 2048):
        raise ValueError(f'向量维度与手册索引不符 {vector.shape}')
    norm = np.linalg.norm(vector, axis=1, keepdims=True)
    if not np.isfinite(norm).all() or norm[0, 0] == 0:
        raise ValueError('向量范数无效')
    return (vector / norm).astype('<f4').tobytes()


def queries():
    source = sys.stdin.buffer.read().decode('utf-8')
    if not sys.argv[1:]:
        return [source]
    if sys.argv[1:] != ['--batch']:
        raise ValueError('只支持可选参数 --batch')
    batch = json.loads(source)
    if not isinstance(batch, list) or not batch or not all(isinstance(s, str) and s.strip() for s in batch):
        raise ValueError('批量查询需要非空字符串数组')
    return batch


if __name__ == '__main__':
    try:
        # 原生库可能直接写文件描述符，保留独立输出通道以免诊断混入二进制向量。
        with os.fdopen(os.dup(1), 'wb') as output:
            os.dup2(2, 1)
            # 逐条独立编码，避免批量填充改变位置编码和检索排名。
            for query in queries():
                output.write(encode(query))
    except Exception as error:
        sys.exit(f'查询向量生成失败，{error}')
