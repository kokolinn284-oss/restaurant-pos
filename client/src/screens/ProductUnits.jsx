import React from 'react';
import ProductDictionary from '../components/ProductDictionary.jsx';

export default function ProductUnits({ showToast }) {
  return <ProductDictionary kind="unit" showToast={showToast} />;
}
