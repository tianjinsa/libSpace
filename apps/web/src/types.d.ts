declare module 'vue' {
  export interface GlobalComponents {
    Button: (typeof import('primevue/button'))['default']
    InputText: (typeof import('primevue/inputtext'))['default']
    InputNumber: (typeof import('primevue/inputnumber'))['default']
    Select: (typeof import('primevue/select'))['default']
    Dialog: (typeof import('primevue/dialog'))['default']
    Textarea: (typeof import('primevue/textarea'))['default']
    ToggleSwitch: (typeof import('primevue/toggleswitch'))['default']
    Tag: (typeof import('primevue/tag'))['default']
  }
}
export {}
