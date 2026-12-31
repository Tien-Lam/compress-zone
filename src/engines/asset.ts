/** Address of a file from public/, wherever the page is hosted. GitHub Pages serves it from a folder, not the root. */
export const asset = (path: string) => new URL(import.meta.env.BASE_URL + path, self.location.origin).href;
