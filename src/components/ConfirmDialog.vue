<script setup lang="ts">
import { ref } from "vue";
import { useEsc } from "../composables/useEsc";

const props = withDefaults(defineProps<{
  open: boolean;
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  busy?: boolean;
  /** 需要遮住更高层弹窗（如管理浮层）时传入。 */
  zIndex?: number;
}>(), {
  title: "确认操作",
  confirmText: "确认",
  cancelText: "取消",
  danger: false,
  busy: false,
  zIndex: undefined,
});

const emit = defineEmits<{ confirm: []; cancel: [] }>();
const panel = ref<HTMLElement | null>(null);

useEsc(() => {
  if (props.busy) return false;
  emit("cancel");
  return true;
}, { active: () => props.open, element: () => panel.value });
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="modal-mask" :style="zIndex ? { zIndex } : undefined" @click.self="!busy && emit('cancel')">
      <section ref="panel" class="modal confirm-dialog" role="alertdialog" aria-modal="true" :aria-label="title">
        <div class="modal-head">
          <b>{{ title }}</b>
          <button class="btn ghost" :disabled="busy" aria-label="关闭" @click="emit('cancel')">✕</button>
        </div>
        <div class="modal-body">
          <p class="confirm-message">{{ message }}</p>
        </div>
        <div class="modal-foot">
          <button class="btn" :disabled="busy" @click="emit('cancel')">{{ cancelText }}</button>
          <button class="btn" :class="danger ? 'danger' : 'primary'" :disabled="busy" @click="emit('confirm')">
            {{ busy ? "处理中…" : confirmText }}
          </button>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.confirm-dialog { max-width: 440px; }
.confirm-message { margin: 0; color: var(--text); font-size: 13px; line-height: 1.8; white-space: pre-line; }
</style>
