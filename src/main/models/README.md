# Bundled models

## modnet.onnx

Portrait matting for the passport photo tool's background replacement. It runs locally with
onnxruntime-web (WebAssembly) in the main process. Nothing is downloaded at runtime.

- Model: MODNet, "Is a Green Screen Really Necessary for Real-Time Portrait Matting?" (Ke et al.), https://github.com/ZHKKKe/MODNet
- License: Apache-2.0
- File: the fp16 ONNX export `onnx/model_fp16.onnx` from https://huggingface.co/Xenova/modnet
- Size: 12,984,781 bytes
- SHA-256: `25f165da9bfd30830a575f1f0490f1acd995975cb349bc02f3d79332e1fe5cf6`
- Input: RGB, normalised to [-1, 1], sides rounded to multiples of 32 (longest side 512). Output: alpha matte in [0, 1].
