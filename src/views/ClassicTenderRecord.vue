<script setup lang="ts">
import { useRoute } from 'vue-router'
import TendersView from './TendersView.vue'

const route = useRoute()
</script>

<template>
  <TendersView :key="String(route.query.record)" />
</template>
