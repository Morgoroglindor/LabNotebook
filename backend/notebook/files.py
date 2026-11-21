"""Sending stored files to a browser without letting them act as part of the notebook's own pages.

What an uploader's browser says a file is (its content type) is not trusted: a file opens in the browser ("inline")
only when its first bytes show it is a picture or a PDF; anything else, a web page or an SVG with a script included,
downloads instead. Every file response also carries a Content-Security-Policy that forbids scripts, so even a file a
browser opens by itself (an SVG picture opened in its own tab) cannot run code with the visitor's login.
"""
from django.http import FileResponse

# first bytes -> the type a browser may show inline
MAGIC = [
    (b'\x89PNG\r\n\x1a\n', 'image/png'), (b'\xff\xd8\xff', 'image/jpeg'), (b'GIF87a', 'image/gif'), (b'GIF89a', 'image/gif'),
    (b'BM', 'image/bmp'), (b'%PDF-', 'application/pdf'),
]
SANDBOX = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox"


def sniff(head):
    """The safe-to-show type of a file from its first bytes, or None."""
    for magic, kind in MAGIC:
        if head.startswith(magic):
            return kind
    if head[:4] == b'RIFF' and head[8:12] == b'WEBP':
        return 'image/webp'
    return None


def is_svg(head, name):
    return name.lower().endswith('.svg') or b'<svg' in head[:1024].lower()


def serve(field, name, inline_wanted=True, svg_inline=False):
    """A FileResponse for a stored file: inline only for pictures and PDFs recognised by their content; SVG inline
    only when asked (shown as a picture in the page, still without scripts); everything else as a download."""
    f = field.open('rb')
    head = f.read(2048)
    f.seek(0)
    kind = sniff(head)
    if kind is None and svg_inline and is_svg(head, name):
        kind = 'image/svg+xml'
    inline = inline_wanted and kind is not None
    r = FileResponse(f, as_attachment=not inline, filename=name, content_type=kind if inline else 'application/octet-stream')
    r['Content-Security-Policy'] = SANDBOX
    r['X-Content-Type-Options'] = 'nosniff'
    return r

