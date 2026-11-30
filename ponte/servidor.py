#!/usr/bin/env python3
"""
TA-25N LAB — servidor local de recebimento.

Sobe a interface em http://127.0.0.1:8765 e expõe:
  GET /api/arquivos      lista os arquivos de entrada/
  GET /entrada/<nome>    baixa um arquivo de entrada/

Escuta apenas em 127.0.0.1 (loopback). Não exponha este serviço na rede.
"""
from __future__ import annotations

import json
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
ENTRADA = ROOT / "entrada"
HOST = "127.0.0.1"
PORT = int(os.environ.get("TA25N_PORT", "8765"))
EXTENSOES = {".pdf", ".csv", ".txt", ".tsv", ".json"}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def do_GET(self):
        if urlparse(self.path).path == "/api/arquivos":
            self._listar_arquivos()
            return
        super().do_GET()

    def _listar_arquivos(self):
        ENTRADA.mkdir(exist_ok=True)
        arquivos = []
        for item in sorted(ENTRADA.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
            if not item.is_file() or item.suffix.lower() not in EXTENSOES:
                continue
            stat = item.stat()
            arquivos.append({
                "nome": item.name,
                "tamanho": stat.st_size,
                "modificado": stat.st_mtime,
                "tipo": item.suffix.lower(),
            })
        corpo = json.dumps(
            {"ok": True, "pasta": "entrada", "arquivos": arquivos},
            ensure_ascii=False,
        ).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(corpo)))
        self.end_headers()
        self.wfile.write(corpo)

    def log_message(self, fmt, *args):
        # Log enxuto, sem poluir a janela do servidor.
        print("[TA-25N] " + fmt % args)


def main() -> int:
    ENTRADA.mkdir(exist_ok=True)
    try:
        server = ThreadingHTTPServer((HOST, PORT), Handler)
    except OSError as error:
        print(f"Não foi possível abrir {HOST}:{PORT}: {error}")
        print("Feche o outro servidor ou defina TA25N_PORT com outra porta.")
        return 1

    print("=" * 62)
    print(" TA-25N LAB — servidor local")
    print(f" Interface:  http://{HOST}:{PORT}/")
    print(f" Entrada:    {ENTRADA}")
    print(" Coloque PDF/CSV do TA-25N em entrada/ e clique em Atualizar.")
    print(" Feche esta janela para encerrar. Ctrl+C também funciona.")
    print("=" * 62)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nEncerrando…")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
