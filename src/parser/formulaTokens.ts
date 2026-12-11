export function regexLiteralAt(source: string, index: number): RegExpExecArray | null {
	const literal = /\/((?:\\[^\r\n]|\[(?:\\[^\r\n]|[^\]\\\r\n])*\]|[^/\\[\r\n])*)\/([a-z]*)/iy;
	literal.lastIndex = index;
	return literal.exec(source);
}
