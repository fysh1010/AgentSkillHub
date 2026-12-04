<script setup lang="ts">
withDefaults(defineProps<{
  open: boolean;
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  busy?: boolean;
}>(), {
  title: "确认操作",
  confirmText: "确认",
  cancelText: "取消",
  danger: false,
  busy: false,
});

const emit = defineEmits<{ confirm: []; cancel: [] }>();
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="modal-mask" @click.self="!busy && emit('cancel')">
      <section class="modal confirm-dialog" role="alertdialog" aria-modal="true" :aria-label="title">
        <div class="modal-head">
          <b style="font-size: 15px">{{ title }}</b>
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
