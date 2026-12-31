/** Shrinks a photo from the phone before it is sent. */
export async function toUpload(file: File): Promise<{ name: string; body: string }> {
  let blob: Blob = file
  if (file.type.startsWith('image/')) {
    const picture = await createImageBitmap(file)
    const scale = Math.min(1, 2000 / Math.max(picture.width, picture.height))
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(picture.width * scale), height: Math.round(picture.height * scale) })
    canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height)
    blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b ?? file), 'image/jpeg', 0.85))
  }
  const url = await new Promise<string>((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.readAsDataURL(blob)
  })
  return { name: blob === file ? file.name : file.name.replace(/\.\w+$/, '.jpg'), body: url.split(',')[1]! }
}
