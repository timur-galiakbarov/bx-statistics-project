/** XHR сообщает фактически переданные байты, включая загрузку файла в другое хранилище. */
export function uploadPostMedia(url: string, form: FormData, onProgress?: (fraction: number | null) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', url);
    request.timeout = 60_000;
    request.upload.onprogress = (event) => onProgress?.(event.lengthComputable && event.total > 0 ? Math.min(1, event.loaded / event.total) : null);
    request.onload = () => request.status >= 200 && request.status < 300 ? resolve() : reject(new Error('Облако не приняло изображение.'));
    request.onerror = () => reject(new Error('Не удалось передать изображение. Проверьте соединение.'));
    request.ontimeout = () => reject(new Error('Время загрузки изображения истекло. Повторите попытку.'));
    request.onabort = () => reject(new Error('Загрузка изображения отменена.'));
    request.send(form);
  });
}
