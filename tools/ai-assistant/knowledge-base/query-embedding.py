"""从标准输入读取 UTF-8 查询，输出一个与双语手册索引同格式的向量。"""

import os
from pathlib import Path
import sys


def encode(query: str) -> bytes:
    if not query.strip():
        raise ValueError('查询不能为空')
    directory = Path(os.environ.get('MAC50G_EMBED_MODEL') or '~/Models/Qwen3-VL-Embedding-2B-8bit').expanduser()
    if not directory.is_dir():
        raise FileNotFoundError(f'找不到本机向量模型目录 {directory}')

    # 在导入模型库前禁止联网，缺少本机权重时由检索端决定如何降级。
    os.environ.update(HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1',
                      HF_HUB_DISABLE_TELEMETRY='1', TOKENIZERS_PARALLELISM='false')
    from mlx_embeddings import load
    import mlx.core as mx
    import numpy as np

    model, processor = load(str(directory.resolve()))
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


if __name__ == '__main__':
    try:
        # 原生库可能直接写文件描述符，保留独立输出通道以免诊断混入二进制向量。
        with os.fdopen(os.dup(1), 'wb') as output:
            os.dup2(2, 1)
            output.write(encode(sys.stdin.buffer.read().decode('utf-8')))
    except Exception as error:
        sys.exit(f'查询向量生成失败，{error}')
