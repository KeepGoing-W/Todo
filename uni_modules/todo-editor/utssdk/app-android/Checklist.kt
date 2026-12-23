package uts.sdk.modules.todoEditor

import android.graphics.Canvas
import android.graphics.Paint
import android.text.Editable
import android.text.Spannable
import android.text.TextWatcher
import android.text.method.Touch
import android.text.style.ForegroundColorSpan
import android.text.style.ReplacementSpan
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.widget.EditText
import kotlin.math.abs
import kotlin.math.roundToInt

object Checklist {
    private const val MARKER_WIDTH = 1.58f

    // 装饰原输入框，保留系统的整篇选区、输入法和滚动处理。
    @JvmStatic
    fun attach(field: EditText) {
        field.post {
            val checks = CheckTouch(field)
            field.setOnTouchListener { _, event -> checks.handle(event) }
            field.addTextChangedListener(CheckWatcher())
            decorate(field.text, 0, field.length())
        }
    }

    private class CheckWatcher : TextWatcher {
        private var start = 0
        private var end = 0

        override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {}

        override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) {
            this.start = start
            end = start + count
        }

        override fun afterTextChanged(s: Editable) {
            decorate(s, start.coerceAtMost(s.length), end.coerceAtMost(s.length))
        }
    }

    // 只刷新改动涉及的完整段落，合行、拆行时一并清除旧样式。
    private fun decorate(text: Editable, start: Int, end: Int) {
        var from = start
        var to = end
        while (from > 0 && text[from - 1] != '\n') from--
        while (to < text.length && text[to] != '\n') to++
        for (span in text.getSpans(from, to, CheckStyle::class.java)) text.removeSpan(span)
        while (from < to) {
            var stop = from
            while (stop < to && text[stop] != '\n') stop++
            if (text[from] == '☐' || text[from] == '☑') {
                val done = text[from] == '☑'
                val empty = stop == from + 1
                text.setSpan(Marker(done, empty), from, from + 1, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
                if (done && !empty) text.setSpan(DoneColor(), from + 1, stop, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
            from = stop + 1
        }
    }

    private interface CheckStyle
    private class DoneColor : ForegroundColorSpan(0xff92959b.toInt()), CheckStyle

    // 标记只占一个字符。空行提示直接绘制，不进入剪贴板或保存内容。
    private class Marker(val done: Boolean, val empty: Boolean) : ReplacementSpan(), CheckStyle {
        override fun getSize(paint: Paint, text: CharSequence, start: Int, end: Int, fm: Paint.FontMetricsInt?): Int {
            if (fm != null) paint.getFontMetricsInt(fm)
            return (paint.textSize * MARKER_WIDTH).roundToInt()
        }

        override fun draw(canvas: Canvas, text: CharSequence, start: Int, end: Int, x: Float,
                          top: Int, y: Int, bottom: Int, paint: Paint) {
            val p = Paint(paint)
            val size = p.textSize
            val cx = x + size * .58f
            val cy = y + (p.ascent() + p.descent()) / 2
            p.isAntiAlias = true
            p.strokeWidth = size * .08f
            p.style = if (done) Paint.Style.FILL else Paint.Style.STROKE
            p.color = if (done) 0xffffb900.toInt() else 0xffdedfe2.toInt()
            canvas.drawCircle(cx, cy, size * .53f, p)
            if (done) {
                p.color = 0xffffffff.toInt()
                p.strokeCap = Paint.Cap.ROUND
                canvas.drawLine(cx - size * .26f, cy, cx - size * .08f, cy + size * .17f, p)
                canvas.drawLine(cx - size * .08f, cy + size * .17f, cx + size * .27f, cy - size * .17f, p)
            }
            if (empty) {
                p.style = Paint.Style.FILL
                p.color = 0xffb7bbc3.toInt()
                canvas.drawText("待办事项", x + size * MARKER_WIDTH, y.toFloat(), p)
            }
        }
    }

    // 在 EditText 聚焦前接管从圆圈开始的手势，正文触摸仍交给系统编辑。
    private class CheckTouch(private val field: EditText) {
        private val slop = ViewConfiguration.get(field.context).scaledTouchSlop
        private var pressed = -1
        private var downX = 0f
        private var downY = 0f
        private var dragged = false

        fun handle(event: MotionEvent): Boolean {
            val text = field.text
            val action = event.actionMasked
            if (action == MotionEvent.ACTION_DOWN) {
                pressed = markerAt(event)
                // 沿用原生 textarea 在正文按下时重置选区手柄的处理。
                if (pressed < 0 && field.layout != null && field.isCursorVisible) {
                    field.isCursorVisible = false
                    field.isCursorVisible = true
                }
                downX = event.x
                downY = event.y
                dragged = false
                if (field.canScrollVertically(-1) || field.canScrollVertically(1)) {
                    field.parent?.requestDisallowInterceptTouchEvent(true)
                }
            } else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                field.parent?.requestDisallowInterceptTouchEvent(false)
            }
            if (pressed < 0) return false

            // 只借用系统滚动逻辑，避免移动光标、唤起键盘或选中文字。
            Touch.onTouchEvent(field, text, event)
            if (event.pointerCount > 1 || abs(event.x - downX) >= slop || abs(event.y - downY) >= slop) {
                dragged = true
            }
            when (action) {
                MotionEvent.ACTION_UP -> {
                    val index = pressed
                    pressed = -1
                    if (!dragged && event.eventTime - event.downTime < ViewConfiguration.getLongPressTimeout() &&
                        index == markerAt(event)) {
                        text.replace(index, index + 1, if (text[index] == '☑') "☐" else "☑")
                    }
                }
                MotionEvent.ACTION_CANCEL -> pressed = -1
            }
            return true
        }

        // 按实际排版和滚动偏移命中首行，折行及末尾空白不触发勾选。
        private fun markerAt(event: MotionEvent): Int {
            val layout = field.layout ?: return -1
            val text = field.text
            val y = event.y.toInt() + field.scrollY - field.totalPaddingTop
            if (y !in 0 until layout.height) return -1
            val start = layout.getLineStart(layout.getLineForVertical(y))
            if (start >= text.length || text.getSpans(start, start + 1, Marker::class.java).isEmpty()) return -1
            val x = event.x + field.scrollX - field.totalPaddingLeft - layout.getPrimaryHorizontal(start)
            return if (x >= 0 && x < field.textSize * MARKER_WIDTH) start else -1
        }
    }
}
