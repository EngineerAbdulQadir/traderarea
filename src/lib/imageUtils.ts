/**
 * Compresses a chart screenshot file to a JPEG data URL under Firestore's 1 MiB
 * document cap while preserving crisp chart legibility.
 */
export function compressChartImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Please select an image file (PNG, JPG, WebP).'))
      return
    }
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read the selected image file.'))
    reader.onload = (event) => {
      const src = event.target?.result as string
      if (!src) {
        reject(new Error('Selected image file was empty.'))
        return
      }
      const img = new Image()
      img.onerror = () => reject(new Error('Could not decode the selected image.'))
      img.onload = () => {
        const MAX_DIM = 1200
        let { width, height } = img
        if (width > MAX_DIM || height > MAX_DIM) {
          if (width > height) {
            height = Math.round((height * MAX_DIM) / width)
            width = MAX_DIM
          } else {
            width = Math.round((width * MAX_DIM) / height)
            height = MAX_DIM
          }
        }
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'))
          return
        }
        ctx.drawImage(img, 0, 0, width, height)
        let compressed = canvas.toDataURL('image/jpeg', 0.78)
        if (compressed.length > 900_000) {
          compressed = canvas.toDataURL('image/jpeg', 0.6)
        }
        if (compressed.length > 940_000) {
          reject(
            new Error('Try cropping the chart before attaching it. Each image must stay under 1 MB.'),
          )
          return
        }
        resolve(compressed)
      }
      img.src = src
    }
    reader.readAsDataURL(file)
  })
}
