#!/usr/bin/env python3
"""Make the pinned violence ONNX export's image dimensions static for tract."""

import hashlib
import sys
from pathlib import Path

import onnx


SOURCE_SHA256 = "90f5f918763d0b2d74a1b1798a428065bee0be9862110d8a86048806f3f1f361"
PREPARED_SHA256 = "36de6b062bc1e57c6a132724bc25d32d3ce90c75a8bfda37847e7b3da36fca11"
INPUT_SHAPE = (1, 3, 224, 224)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as model_file:
        for chunk in iter(lambda: model_file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit(f"Usage: {sys.argv[0]} MODEL.onnx")

    path = Path(sys.argv[1])
    source_hash = sha256(path)
    if source_hash == PREPARED_SHA256:
        print("Violence model is already prepared.")
        return
    if source_hash != SOURCE_SHA256:
        raise ValueError(f"Unexpected source model SHA-256: {source_hash}")

    model = onnx.load(path)
    if len(model.graph.input) != 1 or len(model.graph.input[0].type.tensor_type.shape.dim) != 4:
        raise ValueError("Expected one rank-4 image input in the violence model")

    for dim, value in zip(model.graph.input[0].type.tensor_type.shape.dim, INPUT_SHAPE):
        dim.ClearField("dim_param")
        dim.dim_value = value
    for output in model.graph.output:
        for dim in output.type.tensor_type.shape.dim:
            if dim.dim_param == "batch_size":
                dim.ClearField("dim_param")
                dim.dim_value = 1

    # Intermediate value_info contains stale symbolic dimensions that conflict
    # with the model's fixed batch/patch-position tensors during tract analysis.
    del model.graph.value_info[:]
    onnx.checker.check_model(model)

    temporary_path = path.with_suffix(path.suffix + ".tmp")
    onnx.save(model, temporary_path)
    temporary_path.replace(path)

    prepared_hash = sha256(path)
    if prepared_hash != PREPARED_SHA256:
        raise ValueError(f"Unexpected prepared model SHA-256: {prepared_hash}")
    print(f"Prepared violence model SHA-256: {prepared_hash}")


if __name__ == "__main__":
    main()
