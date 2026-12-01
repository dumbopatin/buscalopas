# IA para sprites (herramienta externa, en WSL)

No es código del juego. Stable Diffusion WebUI (fork DirectML de lshqqytiger) en
`~/stable-diffusion-webui-directml` (WSL Ubuntu), modelo Deliberate v2, GPU RX 6700 XT vía DirectML.

- **Arrancar**: tras encender el PC, en PowerShell `wsl --shutdown` (si no, "Device removed"); luego en WSL:
  `cd ~/stable-diffusion-webui-directml && setsid bash webui.sh > /tmp/webui.log 2>&1 < /dev/null &`
  UI en http://localhost:7860 (API en /sdapi/v1/txt2img). Python 3.12 de uv (no el 3.14).
- **Sprite rápido**: `bash ~/stable-diffusion-webui-directml/haz-sprite.sh "DESCRIPCIÓN" salida.png 64` (512→pixel-art, fondo negro → transparente).
- **Parche OOM**: `modules/sd_hijack_optimizations.py` fuerza `max_tensor_mb=512` en `einsum_op_dml` (mem_get_info de DirectML miente en WSL). Memoria "unavailable" en /sdapi/v1/memory es normal.
- **Prompts**: fondo transparente → `(solid pure black background:1.4)` + negativo `amber, brown background, beige background, golden background, vignette, gradient background, studio backdrop`. Sin "badge" detrás → negativo `white circle, circular badge, badge, circle frame, roundel, medallion, coin, emblem, ring, white background`. Regenerar con txt2img (img2img arrastra el badge).
- 26/08: probado un tema de LopAmuletos sin círculo → NO convenció, revertido. Refinar prompts/modelo antes de tocar el juego.
- Instalación: requirements con scikit-image 0.24, Pillow 10.4, blendmodes 2023, pydantic<2; `launch_utils.py` usa onnxruntime normal en Linux.
- Tras meter imágenes nuevas en `img/`: `cd dev && npm run imagenes -- --aplicar`.
