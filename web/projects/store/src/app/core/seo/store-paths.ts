export function isPrivateStorePath(url: string): boolean {
  return /^\/(?:cuenta|carrito|checkout|pedidos)(?:[/?;#]|$)|^\/arrepentimiento\/confirmar(?:[/?;#]|$)/.test(url);
}

export function analyticsPath(url: string): string | null {
  const path = url.split(/[?#]/, 1)[0].replace(/\/$/, '') || '/';
  return /^\/(?:tienda|producto\/[a-z0-9-]+|envios|preguntas-frecuentes|contacto|terminos-y-condiciones|politica-de-privacidad)?$/.test(path)
    ? path : null;
}
