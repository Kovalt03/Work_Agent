import React from 'react';
import {Search} from 'lucide-react';

export default function SearchField({label,placeholder,value,onChange}) {
  return <label className="search">
    <Search size={16} aria-hidden="true"/>
    <input data-initial-focus type="search" aria-label={label} placeholder={placeholder} value={value}
      onChange={event=>onChange(event.target.value)}/>
  </label>;
}
