// 每次事务完成后关闭连接，避免占用应用数据目录。仅保存精简的本机报告。
const transaction = async(mode, run) => {
  const db = await new Promise((resolve, reject) => {
    const request = window.indexedDB.open('lx-tag-scan', 1)
    let expired = false
    const fail = () => {
      expired = true
      clearTimeout(timer)
      reject(new Error('无法打开本机标注数据库'))
    }
    const timer = setTimeout(fail, 8000)
    request.onblocked = fail
    request.onupgradeneeded = () => request.result.createObjectStore('reports', { keyPath: 'time' })
    request.onsuccess = () => {
      clearTimeout(timer)
      if (expired) request.result.close()
      else resolve(request.result)
    }
    request.onerror = fail
  })
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('reports', mode)
      const request = run(tx.objectStore('reports'))
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export const loadReports = async() => (await transaction('readonly', store => store.getAll())).reverse()
export const clearReports = async() => transaction('readwrite', store => store.clear())
export const saveReport = async(report) => transaction('readwrite', store => {
  const update = store.put(report)
  const request = store.getAllKeys()
  request.onsuccess = () => {
    for (const key of request.result.slice(0, -10)) store.delete(key)
  }
  return update
})
