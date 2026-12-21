import { forwardRef, useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { Animated, StyleSheet, View } from 'react-native'
import Slider from '@react-native-community/slider'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'

const GUTTER_WIDTH = 20
const MIN_THUMB_HEIGHT = 48

interface FastScrollBarProps {
  viewportHeight: number
  contentHeight: number
  onScrollTo: (offset: number) => void
}

export interface FastScrollBarType {
  syncOffset: (offset: number) => void
  reset: () => void
}

export default forwardRef<FastScrollBarType, FastScrollBarProps>(({ viewportHeight, contentHeight, onScrollTo }, ref) => {
  const theme = useTheme()
  const t = useI18n()
  const [offset, setOffset] = useState(0)
  const [thumbOffset] = useState(() => new Animated.Value(0))
  const [isDragging, setIsDragging] = useState(false)
  const dragging = useRef(false)
  const maxOffset = Math.max(0, contentHeight - viewportHeight)
  const thumbHeight = maxOffset
    ? Math.min(viewportHeight, Math.max(MIN_THUMB_HEIGHT, Math.round(viewportHeight * viewportHeight / contentHeight)))
    : viewportHeight
  const thumbTop = useMemo(() => thumbOffset.interpolate({
    inputRange: [0, maxOffset || 1],
    outputRange: [0, viewportHeight - thumbHeight],
    extrapolate: 'clamp',
  }), [maxOffset, thumbHeight, thumbOffset, viewportHeight])

  const updateOffset = useCallback((position: number) => {
    thumbOffset.setValue(position)
    setOffset(position)
  }, [thumbOffset])

  useImperativeHandle(ref, () => ({
    syncOffset(nextOffset) {
      if (!dragging.current) updateOffset(nextOffset)
    },
    reset() {
      dragging.current = false
      setIsDragging(false)
      updateOffset(0)
    },
  }), [updateOffset])

  if (!maxOffset || !viewportHeight) return null

  const jumpTo = (position: number) => {
    const nextOffset = Math.max(0, Math.min(position, maxOffset))
    updateOffset(nextOffset)
    onScrollTo(nextOffset)
  }

  return (
    <View style={styles.gutter}>
      <Slider
        accessibilityLabel={t('list_fast_scroll')}
        minimumValue={0}
        maximumValue={maxOffset}
        step={1}
        value={Math.min(offset, maxOffset)}
        minimumTrackTintColor="transparent"
        maximumTrackTintColor="transparent"
        thumbTintColor="transparent"
        style={[
          styles.slider,
          {
            width: viewportHeight,
            left: (GUTTER_WIDTH - viewportHeight) / 2,
            top: (viewportHeight - GUTTER_WIDTH) / 2,
          },
        ]}
        onSlidingStart={() => {
          dragging.current = true
          setIsDragging(true)
        }}
        onValueChange={position => {
          // 键盘和读屏调节没有触摸开始及结束事件。
          if (!dragging.current) {
            jumpTo(position)
            return
          }
          // 拖动时直接同步滑块和列表，松手后再回写 Slider 的 value。
          thumbOffset.setValue(position)
          onScrollTo(position)
        }}
        onSlidingComplete={position => {
          dragging.current = false
          setIsDragging(false)
          jumpTo(position)
        }}
      />
      {isDragging
        ? <View pointerEvents="none" style={[styles.track, { backgroundColor: theme['c-primary-alpha-900'] }]} />
        : null}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.thumb,
          isDragging ? styles.expandedThumb : styles.idleThumb,
          {
            backgroundColor: isDragging ? theme['c-primary-alpha-200'] : theme['c-350'],
            height: thumbHeight,
            transform: [{ translateY: thumbTop }],
          },
        ]}
      />
    </View>
  )
})

const styles = StyleSheet.create({
  gutter: {
    width: GUTTER_WIDTH,
  },
  track: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 3,
    width: 16,
    borderRadius: 8,
  },
  thumb: {
    position: 'absolute',
    top: 0,
    right: 3,
  },
  idleThumb: {
    width: 3,
    borderRadius: 2,
  },
  expandedThumb: {
    width: 16,
    borderRadius: 8,
  },
  slider: {
    position: 'absolute',
    height: GUTTER_WIDTH,
    transform: [{ rotate: '90deg' }],
  },
})
