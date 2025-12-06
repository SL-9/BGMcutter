import { useState, useRef, useEffect, useCallback } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js'
import { FFmpeg } from '@ffmpeg/ffmpeg'
import { fetchFile, toBlobURL } from '@ffmpeg/util'

function formatTime(seconds) {
  if (isNaN(seconds) || seconds < 0) seconds = 0
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  const ms = Math.floor((seconds % 1) * 1000)
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`
}

function App() {
  const [audioFile, setAudioFile] = useState(null)
  const [audioUrl, setAudioUrl] = useState(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isPlayingSelection, setIsPlayingSelection] = useState(false)
  const [duration, setDuration] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const [startTime, setStartTime] = useState(0)
  const [endTime, setEndTime] = useState(0)
  const [zoom, setZoom] = useState(50)
  const [waveformHeight, setWaveformHeight] = useState(128)
  const [isExporting, setIsExporting] = useState(false)
  const [exportProgress, setExportProgress] = useState('')
  const [exportFormat, setExportFormat] = useState('mp3')
  const [ffmpegLoaded, setFfmpegLoaded] = useState(false)
  const [isLoadingFfmpeg, setIsLoadingFfmpeg] = useState(false)

  const waveformRef = useRef(null)
  const wavesurferRef = useRef(null)
  const regionsRef = useRef(null)
  const regionRef = useRef(null)
  const ffmpegRef = useRef(new FFmpeg())
  const isPlayingSelectionRef = useRef(false)
  const isDraggingRef = useRef(false)
  const dragStartYRef = useRef(0)
  const dragStartHeightRef = useRef(128)

  // Load FFmpeg
  const loadFfmpeg = useCallback(async () => {
    if (ffmpegLoaded || isLoadingFfmpeg) return
    setIsLoadingFfmpeg(true)
    setExportProgress('FFmpegを読み込み中...')
    
    const ffmpeg = ffmpegRef.current
    ffmpeg.on('progress', ({ progress }) => {
      setExportProgress(`処理中... ${Math.round(progress * 100)}%`)
    })

    try {
      const baseURL = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm'
      await ffmpeg.load({
        coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
        wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
      })
      setFfmpegLoaded(true)
      setExportProgress('')
    } catch (error) {
      console.error('FFmpeg load error:', error)
      setExportProgress('FFmpegの読み込みに失敗しました')
    } finally {
      setIsLoadingFfmpeg(false)
    }
  }, [ffmpegLoaded, isLoadingFfmpeg])

  // Initialize WaveSurfer
  useEffect(() => {
    if (!audioUrl || !waveformRef.current) return

    // Destroy previous instance
    if (wavesurferRef.current) {
      wavesurferRef.current.destroy()
    }

    const regions = RegionsPlugin.create()
    regionsRef.current = regions

    const ws = WaveSurfer.create({
      container: waveformRef.current,
      waveColor: '#4f46e5',
      progressColor: '#818cf8',
      cursorColor: '#f59e0b',
      cursorWidth: 2,
      height: 128,
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      plugins: [regions],
    })

    wavesurferRef.current = ws

    ws.load(audioUrl)

    ws.on('ready', () => {
      const dur = ws.getDuration()
      setDuration(dur)
      setStartTime(0)
      setEndTime(dur)

      // Create initial region
      const region = regions.addRegion({
        start: 0,
        end: dur,
        color: 'rgba(99, 102, 241, 0.3)',
        drag: true,
        resize: true,
      })
      regionRef.current = region

      // Region update handler
      region.on('update-end', () => {
        setStartTime(region.start)
        setEndTime(region.end)
      })
    })

    ws.on('audioprocess', () => {
      const time = ws.getCurrentTime()
      setCurrentTime(time)
      
      // Loop within selection when playing selection
      if (isPlayingSelectionRef.current && regionRef.current) {
        if (time >= regionRef.current.end) {
          ws.setTime(regionRef.current.start)
        }
      }
    })

    ws.on('seeking', () => {
      setCurrentTime(ws.getCurrentTime())
    })

    ws.on('play', () => setIsPlaying(true))
    ws.on('pause', () => {
      setIsPlaying(false)
      setIsPlayingSelection(false)
      isPlayingSelectionRef.current = false
    })
    ws.on('finish', () => {
      setIsPlaying(false)
      setIsPlayingSelection(false)
      isPlayingSelectionRef.current = false
    })

    return () => {
      ws.destroy()
    }
  }, [audioUrl])

  // Handle horizontal zoom
  useEffect(() => {
    if (wavesurferRef.current) {
      wavesurferRef.current.zoom(zoom)
    }
  }, [zoom])

  // Handle waveform height change
  useEffect(() => {
    if (wavesurferRef.current) {
      wavesurferRef.current.setOptions({ height: waveformHeight })
    }
  }, [waveformHeight])

  // Vertical resize handlers
  const handleResizeMouseDown = (e) => {
    e.preventDefault()
    isDraggingRef.current = true
    dragStartYRef.current = e.clientY
    dragStartHeightRef.current = waveformHeight
    document.addEventListener('mousemove', handleResizeMouseMove)
    document.addEventListener('mouseup', handleResizeMouseUp)
  }

  const handleResizeMouseMove = useCallback((e) => {
    if (!isDraggingRef.current) return
    const deltaY = e.clientY - dragStartYRef.current
    const newHeight = Math.max(64, Math.min(400, dragStartHeightRef.current + deltaY))
    setWaveformHeight(newHeight)
  }, [])

  const handleResizeMouseUp = useCallback(() => {
    isDraggingRef.current = false
    document.removeEventListener('mousemove', handleResizeMouseMove)
    document.removeEventListener('mouseup', handleResizeMouseUp)
  }, [handleResizeMouseMove])

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0]
    if (file) {
      setAudioFile(file)
      const url = URL.createObjectURL(file)
      setAudioUrl(url)
      // Preload FFmpeg when file is uploaded
      loadFfmpeg()
    }
  }

  const handleDrop = (e) => {
    e.preventDefault()
    const file = e.dataTransfer.files?.[0]
    if (file && (file.type.includes('audio') || file.name.match(/\.(mp3|wav|m4a)$/i))) {
      setAudioFile(file)
      const url = URL.createObjectURL(file)
      setAudioUrl(url)
      loadFfmpeg()
    }
  }

  const handleDragOver = (e) => {
    e.preventDefault()
  }

  const togglePlayPause = () => {
    if (wavesurferRef.current) {
      // Stop selection mode when using regular play/pause
      setIsPlayingSelection(false)
      isPlayingSelectionRef.current = false
      wavesurferRef.current.playPause()
    }
  }

  const playSelection = () => {
    if (wavesurferRef.current && regionRef.current) {
      if (isPlayingSelection) {
        // Stop selection playback
        wavesurferRef.current.pause()
        setIsPlayingSelection(false)
        isPlayingSelectionRef.current = false
      } else {
        // Start selection playback with loop
        setIsPlayingSelection(true)
        isPlayingSelectionRef.current = true
        wavesurferRef.current.setTime(regionRef.current.start)
        wavesurferRef.current.play()
      }
    }
  }

  const exportClip = async () => {
    if (!audioFile || !ffmpegLoaded) {
      if (!ffmpegLoaded) {
        await loadFfmpeg()
        if (!ffmpegRef.current) return
      }
      return
    }

    setIsExporting(true)
    setExportProgress('処理を開始...')

    try {
      const ffmpeg = ffmpegRef.current
      const inputName = 'input' + getExtension(audioFile.name)
      const outputName = exportFormat === 'wav' ? 'output.wav' : 'output.mp3'

      setExportProgress('ファイルを読み込み中...')
      await ffmpeg.writeFile(inputName, await fetchFile(audioFile))

      const clipDuration = endTime - startTime
      setExportProgress('オーディオをクリップ中...')
      
      const ffmpegArgs = exportFormat === 'wav'
        ? [
            '-i', inputName,
            '-ss', startTime.toString(),
            '-t', clipDuration.toString(),
            '-acodec', 'pcm_s16le',
            outputName
          ]
        : [
            '-i', inputName,
            '-ss', startTime.toString(),
            '-t', clipDuration.toString(),
            '-acodec', 'libmp3lame',
            '-b:a', '192k',
            outputName
          ]
      
      await ffmpeg.exec(ffmpegArgs)

      setExportProgress('ファイルを準備中...')
      const data = await ffmpeg.readFile(outputName)
      const mimeType = exportFormat === 'wav' ? 'audio/wav' : 'audio/mp3'
      const blob = new Blob([data.buffer], { type: mimeType })
      const url = URL.createObjectURL(blob)

      // Download
      const a = document.createElement('a')
      a.href = url
      const baseName = audioFile.name.replace(/\.[^/.]+$/, '')
      a.download = `${baseName}_clip.${exportFormat}`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)

      // Cleanup
      await ffmpeg.deleteFile(inputName)
      await ffmpeg.deleteFile(outputName)

      setExportProgress('完了!')
      setTimeout(() => setExportProgress(''), 2000)
    } catch (error) {
      console.error('Export error:', error)
      setExportProgress('エクスポートに失敗しました')
    } finally {
      setIsExporting(false)
    }
  }

  const getExtension = (filename) => {
    const match = filename.match(/\.[^/.]+$/)
    return match ? match[0] : '.mp3'
  }

  return (
    <div className="min-h-screen bg-gray-900 text-gray-100 py-8 px-4">
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-indigo-400 mb-2">BGM Cutter</h1>
          <p className="text-gray-400">オーディオファイルをアップロードして、必要な部分だけをクリップ</p>
        </div>

        {/* Upload Area */}
        {!audioUrl && (
          <div
            className="border-2 border-dashed border-gray-600 rounded-xl p-12 text-center hover:border-indigo-500 transition-colors cursor-pointer"
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            onClick={() => document.getElementById('file-input').click()}
          >
            <input
              id="file-input"
              type="file"
              accept=".mp3,.wav,.m4a,audio/*"
              onChange={handleFileUpload}
              className="hidden"
            />
            <div className="text-gray-400">
              <svg className="w-16 h-16 mx-auto mb-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
              </svg>
              <p className="text-lg mb-2">クリックまたはドラッグ＆ドロップ</p>
              <p className="text-sm text-gray-500">MP3, WAV, M4A に対応</p>
            </div>
          </div>
        )}

        {/* Audio Editor */}
        {audioUrl && (
          <div className="space-y-6">
            {/* File Info */}
            <div className="flex items-center justify-between bg-gray-800 rounded-lg p-4">
              <div className="flex items-center gap-3">
                <svg className="w-8 h-8 text-indigo-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
                </svg>
                <div>
                  <p className="font-medium">{audioFile?.name}</p>
                  <p className="text-sm text-gray-400">長さ: {formatTime(duration)}</p>
                </div>
              </div>
              <button
                onClick={() => {
                  setAudioUrl(null)
                  setAudioFile(null)
                  setStartTime(0)
                  setEndTime(0)
                  setDuration(0)
                }}
                className="text-gray-400 hover:text-white transition-colors"
              >
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Waveform */}
            <div className="bg-gray-800 rounded-lg p-4">
              <div ref={waveformRef} className="w-full" />
              
              {/* Resize Handle */}
              <div
                onMouseDown={handleResizeMouseDown}
                className="h-3 mt-2 cursor-ns-resize flex items-center justify-center group"
              >
                <div className="w-16 h-1 bg-gray-600 rounded-full group-hover:bg-indigo-500 transition-colors" />
              </div>
              <p className="text-xs text-gray-500 text-center">上のバーを下にドラッグで縦拡大</p>
              
              {/* Horizontal Zoom Control */}
              <div className="flex items-center gap-4 mt-3">
                <span className="text-sm text-gray-400">ズーム:</span>
                <input
                  type="range"
                  min="10"
                  max="200"
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                  className="flex-1 h-2 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-indigo-500"
                />
                <span className="text-sm text-gray-400 w-12">{zoom}%</span>
              </div>
            </div>

            {/* Time Display */}
            <div className="grid grid-cols-3 gap-4">
              <div className="bg-gray-800 rounded-lg p-4 text-center">
                <p className="text-sm text-gray-400 mb-1">開始位置</p>
                <p className="text-xl font-mono text-green-400">{formatTime(startTime)}</p>
              </div>
              <div className="bg-gray-800 rounded-lg p-4 text-center">
                <p className="text-sm text-gray-400 mb-1">現在位置</p>
                <p className="text-xl font-mono text-amber-400">{formatTime(currentTime)}</p>
              </div>
              <div className="bg-gray-800 rounded-lg p-4 text-center">
                <p className="text-sm text-gray-400 mb-1">終了位置</p>
                <p className="text-xl font-mono text-red-400">{formatTime(endTime)}</p>
              </div>
            </div>

            {/* Selection Duration */}
            <div className="bg-gray-800 rounded-lg p-4 text-center">
              <p className="text-sm text-gray-400 mb-1">選択範囲の長さ</p>
              <p className="text-2xl font-mono text-indigo-400">{formatTime(endTime - startTime)}</p>
            </div>

            {/* Controls */}
            <div className="flex flex-wrap justify-center gap-4">
              <button
                onClick={togglePlayPause}
                className="flex items-center gap-2 px-6 py-3 bg-gray-700 hover:bg-gray-600 rounded-lg transition-colors"
              >
                {isPlaying ? (
                  <>
                    <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                      <path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z" />
                    </svg>
                    一時停止
                  </>
                ) : (
                  <>
                    <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                    再生
                  </>
                )}
              </button>

              <button
                onClick={playSelection}
                className={`flex items-center gap-2 px-6 py-3 rounded-lg transition-colors ${isPlayingSelection ? 'bg-indigo-400 hover:bg-indigo-300' : 'bg-indigo-600 hover:bg-indigo-500'}`}
              >
                {isPlayingSelection ? (
                  <>
                    <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                      <path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z" />
                    </svg>
                    選択範囲を停止
                  </>
                ) : (
                  <>
                    <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                    選択範囲を再生
                  </>
                )}
              </button>

              {/* Export Format Selector */}
              <div className="flex items-center gap-2 bg-gray-700 rounded-lg px-3 py-2">
                <span className="text-sm text-gray-400">形式:</span>
                <select
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value)}
                  className="bg-gray-600 text-white rounded px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="mp3">MP3</option>
                  <option value="wav">WAV</option>
                </select>
              </div>

              <button
                onClick={exportClip}
                disabled={isExporting || !ffmpegLoaded && !isLoadingFfmpeg}
                className="flex items-center gap-2 px-6 py-3 bg-green-600 hover:bg-green-500 disabled:bg-gray-600 disabled:cursor-not-allowed rounded-lg transition-colors"
              >
                {isExporting ? (
                  <>
                    <svg className="w-5 h-5 animate-spin" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                    </svg>
                    エクスポート中...
                  </>
                ) : (
                  <>
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                    </svg>
                    クリップをエクスポート
                  </>
                )}
              </button>
            </div>

            {/* Progress/Status */}
            {exportProgress && (
              <div className="text-center text-sm text-gray-400 bg-gray-800 rounded-lg p-3">
                {exportProgress}
              </div>
            )}

            {/* Instructions */}
            <div className="bg-gray-800/50 rounded-lg p-4 text-sm text-gray-400">
              <p className="font-medium text-gray-300 mb-2">使い方:</p>
              <ul className="list-disc list-inside space-y-1">
                <li>波形上の紫色の範囲をドラッグして移動</li>
                <li>範囲の端をドラッグしてサイズを調整</li>
                <li>「選択範囲を再生」で選択部分をプレビュー</li>
                <li>「クリップをエクスポート」でMP3またはWAVとしてダウンロード</li>
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default App
