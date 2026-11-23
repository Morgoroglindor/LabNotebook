# The structure reader (optional): MolScribe reads drawn structures in the library's PDFs into SMILES, on the CPU.
# About 2 GB with its model (1.1 GB, downloaded once when the image is built). Started with the "structures" profile:
#     docker compose --profile structures up -d --build
# MolScribe needs PyTorch 1.x, hence Python 3.10 here (the notebook's own server runs 3.13).
FROM python:3.10-slim

RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr libgl1 libglib2.0-0 curl \
    && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir torch==1.13.1+cpu torchvision==0.14.1+cpu --extra-index-url https://download.pytorch.org/whl/cpu
COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt
RUN mkdir -p /models && curl -fL -o /models/swin_base_char_aux_1m680k.pth \
    https://huggingface.co/yujieq/MolScribe/resolve/main/swin_base_char_aux_1m680k.pth
COPY app.py test_app.py /app/
WORKDIR /app
ENV PORT=8010
EXPOSE 8010
CMD ["python", "app.py"]
